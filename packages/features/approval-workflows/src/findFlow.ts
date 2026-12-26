import type { DatabaseAdapter, Identity } from "better-apps"
import { checkFlow, type FlowProblem } from "./checkFlow.js"
import { rulesFor, stepsOf, type Config, type StartableFlow } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { countOf, keyOf } from "./flow.js"
import { asSaved, jsonBytes } from "./json.js"
import { limits } from "./limits.js"
import { findIn } from "./loadRun.js"
import type { StartInput } from "./options.js"
import { flowModel, type Definition, type FlowRow, type RunRow } from "./schema.js"

type FlowName = { subjectType: string; flow: string }

const unknownFlow = ({ subjectType, flow }: FlowName) =>
  refuseInput(`The "${subjectType}" subject type has no "${flow}" flow.`)

/** Where a type of record gets a flow: the app's code, its organization if that has made one, or nowhere. */
export function sourceOf(config: Config, { subjectType, flow }: FlowName): "code" | "organization" | null {
  const { flows, orgFlows } = rulesFor(config, subjectType)
  if (config.flows.has(flow)) {
    return flows?.includes(flow) ? "code" : null
  }
  return orgFlows ? "organization" : null
}

/** Refuses a flow that a type of record can't have. One its organization just hasn't made can still come. */
export function requirePossible(config: Config, name: FlowName): void {
  if (sourceOf(config, name) === null) {
    throw new WorkflowsError("NOT_FOUND", `The "${name.subjectType}" subject type has no "${name.flow}" flow.`)
  }
}

/** The flow in code that a record can use, or `null` when it could only be its organization's. */
export function findFlowInCode(config: Config, name: FlowName): StartableFlow | null {
  return sourceOf(config, name) === null ? unknownFlow(name) : (config.flows.get(name.flow) ?? null)
}

/** The requirements that count everyone with a role, when the identity provider can't say who that is. */
function findRoleProblems(identity: Identity, definition: Definition): FlowProblem[] {
  if (identity.listMembers) {
    return []
  }
  return stepsOf(definition).flatMap(({ key: step, requires }) =>
    requires.flatMap((requirement) =>
      "role" in requirement && (requirement.vote || typeof countOf(requirement) !== "number")
        ? [
            {
              step,
              message:
                `The identity provider can't list who has the "${requirement.role}" role, so ` +
                `"${keyOf(requirement)}" can only ask for a number of approvals.`
            }
          ]
        : []
    )
  )
}

/** Refuses a flow in code that the identity provider can't do. */
export function requireRoles(identity: Identity, { definition }: StartableFlow): void {
  const [problem] = findRoleProblems(identity, definition)
  if (problem) {
    refuseInput(`${problem.message} That's in the "${problem.step}" step.`)
  }
}

/** Everything wrong with an organization's flow as the app is now. */
export function findProblems(
  config: Config,
  identity: Identity,
  { subjectTypes, definition }: { subjectTypes: readonly string[]; definition: Definition }
): FlowProblem[] {
  const { subjects } = config.options
  const problems = checkFlow(definition, config.names)
  return [
    ...subjectTypes
      .filter((type) => !Object.hasOwn(subjects, type) || !subjects[type]?.orgFlows)
      .map((type) => ({ step: null, message: `The app doesn't let organizations make flows for "${type}".` })),
    ...problems,
    // A flow with other problems can be too broken to go through.
    ...(problems.length > 0 ? [] : findRoleProblems(identity, definition))
  ]
}

/** An organization's flow with its name, as runs keep one. */
export function definitionOfRow({ name, definition }: Pick<FlowRow, "name" | "definition">): Definition {
  return { name, ...definition }
}

/** Everything that keeps a stored flow from starting a run, such as a condition the app no longer has. */
export function problemsOf(config: Config, identity: Identity, row: FlowRow): FlowProblem[] {
  const { key, subjectTypes } = row
  return [
    ...(config.flows.has(key)
      ? [{ step: null, message: `The app has its own "${key}" flow, which is used instead.` }]
      : []),
    ...findProblems(config, identity, { subjectTypes, definition: definitionOfRow(row) })
  ]
}

type Reader = { db: DatabaseAdapter; identity: Identity }

/** The flow a record's run can start with now: one in code, or its organization's. Otherwise `INVALID_INPUT`. */
export async function findFlow(
  config: Config,
  { db, identity }: Reader,
  { orgId, ...name }: FlowName & { orgId: string }
): Promise<StartableFlow> {
  const inCode = findFlowInCode(config, name)
  if (inCode) {
    requireRoles(identity, inCode)
    return inCode
  }
  const row = await db.findOne<FlowRow>({
    model: flowModel,
    where: [
      { field: "orgId", value: orgId },
      { field: "key", value: name.flow }
    ]
  })
  if (!row?.subjectTypes.includes(name.subjectType)) {
    return unknownFlow(name)
  }
  if (!row.enabled) {
    return refuseInput(`The "${row.name}" flow is turned off.`)
  }
  if (problemsOf(config, identity, row).length > 0) {
    return refuseInput(`The "${row.name}" flow can't be used until an admin fixes it.`)
  }
  return { key: row.key, definition: definitionOfRow(row), version: row.version, schema: null }
}

/** Whether each of these records could start a run with a flow now, in the same order. */
export async function canUseFlows(
  config: Config,
  { db, identity }: Reader,
  uses: readonly (FlowName & { orgId: string })[]
): Promise<boolean[]> {
  const sources = uses.map((use) => sourceOf(config, use))
  const stored = uses.filter((_, index) => sources[index] === "organization")
  const found = await Promise.all(
    [...new Set(stored.map(({ orgId }) => orgId))].map(async (orgId) =>
      findIn<FlowRow>(
        db,
        flowModel,
        "key",
        stored.filter((use) => use.orgId === orgId).map(({ flow }) => flow),
        [{ field: "orgId", value: orgId }]
      )
    )
  )
  const usable = found.flat().filter((row) => row.enabled && problemsOf(config, identity, row).length === 0)
  return uses.map(
    ({ orgId, subjectType, flow }, index) =>
      sources[index] === "code" ||
      (sources[index] === "organization" &&
        usable.some((row) => row.orgId === orgId && row.key === flow && row.subjectTypes.includes(subjectType)))
  )
}

/** Refuses approvers that don't match the words the flow uses for people whoever starts it chooses. */
export function checkApprovers({ definition }: StartableFlow, approvers: StartInput["approvers"] = {}) {
  const words = new Set(
    stepsOf(definition).flatMap(({ requires }) => requires.flatMap((one) => ("chosen" in one ? one.chosen : [])))
  )
  const unknown = Object.keys(approvers).find((word) => !words.has(word))
  if (unknown !== undefined) {
    refuseInput(`This flow has nobody called "${unknown}" to choose.`)
  }
  const missing = [...words].find((word) => !approvers[word]?.length)
  if (missing !== undefined) {
    refuseInput(`Choose at least one person for "${missing}".`)
  }
  return Object.fromEntries(Object.entries(approvers).map(([word, people]) => [word, [...people]]))
}

/** Facts as a run keeps them. */
function keptFacts(facts: unknown): Record<string, unknown> | null {
  if (facts === undefined || facts === null) {
    return null
  }
  const saved = asSaved(facts)
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) {
    return refuseInput("The run's `data` must be an object that JSON can hold.")
  }
  if (jsonBytes(saved) > limits.dataBytes) {
    return refuseInput(`The run's \`data\` must be at most ${limits.dataBytes / 1024} KB.`)
  }
  return { ...saved }
}

/**
 * Checks a run's facts with the flow's own schema, and returns them as the schema does and as they were given. A flow in
 * code without a schema takes none, and an organization's any.
 */
export async function checkFacts(
  flow: Pick<StartableFlow, "schema"> | null,
  data: Record<string, unknown> | undefined
): Promise<Pick<RunRow, "data" | "givenData">> {
  let facts: unknown = data
  if (flow?.schema) {
    const result = await flow.schema["~standard"].validate(data)
    if (result.issues) {
      return refuseInput("The run's `data` isn't valid.", result.issues)
    }
    facts = result.value
  } else if (flow && data !== undefined) {
    return refuseInput("This flow has no `data` schema, so it takes no `data`.")
  }
  return { data: keptFacts(facts), givenData: keptFacts(data) }
}
