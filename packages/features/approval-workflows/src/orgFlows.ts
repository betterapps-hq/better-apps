import type { StandardSchemaIssue, Where } from "better-apps"
import type { FlowProblem } from "./checkFlow.js"
import { describeProblems, isFlowKey, type Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import type { EventFlow } from "./events.js"
import { definitionOfRow, findProblems, problemsOf } from "./findFlow.js"
import { inputs } from "./inputs.js"
import { jsonBytes, sortedJson } from "./json.js"
import { limits } from "./limits.js"
import type { Context, Engine } from "./loadRun.js"
import type { CreateFlowInput, FlowOrg, FlowRef, RemoveFlowInput, UpdateFlowInput } from "./options.js"
import { requireOrgManager, runHook } from "./rules.js"
import { flowModel, type Definition, type FlowRow } from "./schema.js"

/** How often a change is worked out again after another one got there first. */
const maxAttempts = 10

/** A flow an organization made, without its steps. */
export type OrganizationFlowSummary = {
  /** What other calls take as the `flow`. */
  key: string
  name: string
  /** The kinds of records that can use it. */
  subjectTypes: string[]
  /** Whether a run can start with it. One that's going keeps going either way. */
  enabled: boolean
  /** Goes up with each change. `updateFlow` takes it as `ifVersion`. */
  version: number
  /** Why no run can start with it, such as a condition the app no longer has. Empty when one can. */
  problems: FlowProblem[]
}

/** A flow an organization made. */
export type OrganizationFlow = OrganizationFlowSummary & { definition: Definition }

function summarize(config: Config, { identity }: Context, row: FlowRow): OrganizationFlowSummary {
  const { key, name, subjectTypes, enabled, version } = row
  return { key, name, subjectTypes, enabled, version, problems: problemsOf(config, identity, row) }
}

function describe(config: Config, context: Context, row: FlowRow): OrganizationFlow {
  return { ...summarize(config, context, row), definition: definitionOfRow(row) }
}

function eventFlow({ orgId, key, name, subjectTypes, enabled, version }: FlowRow): EventFlow {
  return { orgId: orgId || null, key, name, subjectTypes, enabled, version }
}

const byKey = (orgId: string, key: string): Where[] => [
  { field: "orgId", value: orgId },
  { field: "key", value: key }
]

const changedSince = () =>
  new WorkflowsError("CONFLICT", "Someone else has changed this flow. Reload it and try again.")

async function requireFlow({ db }: Context, orgId: string, key: string): Promise<FlowRow> {
  const row = await db.findOne<FlowRow>({ model: flowModel, where: byKey(orgId, key) })
  if (!row) {
    throw new WorkflowsError("NOT_FOUND", "That flow doesn't exist.")
  }
  return row
}

/** A problem with the place it's at in the input, so a page can show it beside its step. */
function issueOf(definition: Definition, { step, message }: FlowProblem): StandardSchemaIssue {
  const place = (["steps", "detours"] as const).flatMap((list) => {
    const index = definition[list]?.findIndex(({ key }) => key === step) ?? -1
    return index === -1 ? [] : [list, index]
  })
  return { message, path: ["definition", ...place] }
}

/** Refuses a flow that couldn't start a run, with everything that's wrong with it. */
function requireSound(config: Config, { identity }: Context, subjectTypes: readonly string[], definition: Definition) {
  if (jsonBytes(definition) > limits.flowBytes) {
    refuseInput(`A flow must be at most ${limits.flowBytes / 1024} KB.`)
  }
  const problems = findProblems(config, identity, { subjectTypes, definition })
  if (problems.length > 0) {
    refuseInput(
      `This flow can't be used:\n${describeProblems(problems)}`,
      problems.map((problem) => issueOf(definition, problem))
    )
  }
}

function columnsOf({ name, ...definition }: Definition): Pick<FlowRow, "name" | "definition"> {
  return { name, definition }
}

/** What reading or saving one flow answers. */
export type FlowAnswer = { flow: OrganizationFlow }

export async function createFlow(config: Config, context: Context, input: CreateFlowInput): Promise<FlowAnswer> {
  const orgId = await requireOrgManager(config, context, input.orgId)
  const { key } = input
  if (!isFlowKey(key)) {
    refuseInput("A flow's key must be lowercase words joined by hyphens, each starting with a letter.")
  }
  if (config.flows.has(key)) {
    throw new WorkflowsError("TAKEN", `The app already has a "${key}" flow. Choose another key.`)
  }
  const changed = await runHook(
    config.options.hooks?.before?.createFlow,
    { input, author: context.author, context },
    inputs.createFlow
  )
  const { subjectTypes, definition, enabled = true } = changed
  requireSound(config, context, subjectTypes, definition)
  if ((await context.db.count({ model: flowModel, where: [{ field: "orgId", value: orgId }] })) >= limits.orgFlows) {
    throw new WorkflowsError(
      "LIMIT_EXCEEDED",
      `An organization can have up to ${limits.orgFlows} flows. Remove one to make another.`
    )
  }
  const row: FlowRow = {
    id: crypto.randomUUID(),
    orgId,
    key,
    subjectTypes: [...new Set(subjectTypes)],
    ...columnsOf(definition),
    enabled,
    version: 1
  }
  context.emit("flow.created", { flow: eventFlow(row) })
  try {
    await context.db.batch([{ type: "create", model: flowModel, data: row }])
  } catch (error) {
    if (await context.db.findOne({ model: flowModel, where: byKey(orgId, key) })) {
      throw new WorkflowsError("TAKEN", `You already have a "${key}" flow. Choose another key.`, { cause: error })
    }
    throw error
  }
  return { flow: describe(config, context, row) }
}

/**
 * Changes a flow from the version it has now, and works the change out again when another one got there first. `change`
 * returns `null` to leave it alone.
 */
export async function changeFlow(
  { db, emit, author }: Pick<Engine, "db" | "emit" | "author">,
  read: () => Promise<FlowRow | null>,
  change: (row: FlowRow) => Partial<FlowRow> | null
): Promise<FlowRow | null> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const row = await read()
    const changes = row && change(row)
    if (!row || !changes) {
      return row
    }
    const changed = await db.incrementOne<FlowRow>({
      model: flowModel,
      where: [
        { field: "id", value: row.id },
        { field: "version", value: row.version }
      ],
      increment: { version: 1 },
      set: changes
    })
    if (changed) {
      emit("flow.updated", { flow: eventFlow(changed) }, { author })
      return changed
    }
  }
  throw new WorkflowsError("CONFLICT", "Too many people changed this at once. Try again.")
}

/** Whether changes leave a flow as it is, whatever order its fields come in. */
function isUnchanged(row: FlowRow, changes: Partial<FlowRow>): boolean {
  return sortedJson({ ...row, ...changes }) === sortedJson(row)
}

/** Changes what the input names about a flow. What's the same already is neither saved nor told to anyone. */
export async function updateFlow(config: Config, context: Context, input: UpdateFlowInput): Promise<FlowAnswer> {
  const orgId = await requireOrgManager(config, context, input.orgId)
  const { flow: key, ifVersion } = input
  const requireVersion = ({ version }: FlowRow) => {
    if (ifVersion !== undefined && ifVersion !== version) {
      throw changedSince()
    }
  }
  requireVersion(await requireFlow(context, orgId, key))
  const { subjectTypes, definition, enabled } = await runHook(
    config.options.hooks?.before?.updateFlow,
    { input, author: context.author, context },
    inputs.updateFlow
  )
  const changed = await changeFlow(
    context,
    async () => requireFlow(context, orgId, key),
    (row) => {
      requireVersion(row)
      // One that a deploy broke can still be turned off.
      if (subjectTypes !== undefined || definition !== undefined) {
        requireSound(config, context, subjectTypes ?? row.subjectTypes, definition ?? definitionOfRow(row))
      }
      const changes = {
        ...(definition === undefined ? {} : columnsOf(definition)),
        ...(subjectTypes === undefined ? {} : { subjectTypes: [...new Set(subjectTypes)] }),
        ...(enabled === undefined ? {} : { enabled })
      }
      return isUnchanged(row, changes) ? null : changes
    }
  )
  if (!changed) {
    throw new WorkflowsError("NOT_FOUND", "That flow doesn't exist.")
  }
  return { flow: describe(config, context, changed) }
}

/** Removes a flow. Its runs keep going, and their approvals stand. */
export async function removeFlow(config: Config, context: Context, input: RemoveFlowInput): Promise<void> {
  const orgId = await requireOrgManager(config, context, input.orgId)
  const row = await requireFlow(context, orgId, input.flow)
  if (input.ifVersion !== undefined && input.ifVersion !== row.version) {
    throw changedSince()
  }
  await runHook(config.options.hooks?.before?.removeFlow, { input, author: context.author, context }, inputs.removeFlow)
  const removed = await context.db.deleteMany({
    model: flowModel,
    where: [
      { field: "id", value: row.id },
      { field: "version", value: row.version }
    ]
  })
  if (removed === 0) {
    // Someone else has removed it in the meantime, or has changed it.
    await requireFlow(context, orgId, row.key)
    throw changedSince()
  }
  context.emit("flow.removed", { flow: eventFlow(row) })
}

export async function getFlow(config: Config, context: Context, input: FlowRef): Promise<FlowAnswer> {
  const orgId = await requireOrgManager(config, context, input.orgId)
  return { flow: describe(config, context, await requireFlow(context, orgId, input.flow)) }
}

export async function listFlows(
  config: Config,
  context: Context,
  input: FlowOrg | undefined
): Promise<{ flows: OrganizationFlowSummary[] }> {
  const orgId = await requireOrgManager(config, context, input?.orgId)
  const rows = await context.db.findMany<FlowRow>({
    model: flowModel,
    where: [{ field: "orgId", value: orgId }],
    sortBy: { field: "key", direction: "asc" }
  })
  return { flows: rows.map((row) => summarize(config, context, row)) }
}
