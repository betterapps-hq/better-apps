import type { Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { limits } from "./limits.js"
import { findIn, findRun, type Context } from "./loadRun.js"
import type { PageInput, RunInput } from "./options.js"
import { isSomeone, partyOf, type Party } from "./people.js"
import { unseen } from "./rules.js"
import {
  logModel,
  responseModel,
  stepModel,
  type HistoryType,
  type LogDetails,
  type LogRow,
  type ResponseRow,
  type StepRow
} from "./schema.js"
import {
  seeRuns,
  seesVotes,
  toRunPerson,
  toRunResponse,
  usersById,
  type RunPerson,
  type RunResponse,
  type SeenRun
} from "./viewRuns.js"

/** One thing that happened to a run. */
export type HistoryEntry = {
  id: string
  /** What happened. More may be added, so show one you don't know by its name. */
  type: HistoryType
  /** The step it happened at, or `null` for the whole run. */
  step: { id: string; key: string; name: string } | null
  /** Who did it. `null` for the app itself, and for what a closed vote led to. */
  person: RunPerson | null
  /** Who it's about, such as someone an admin added. */
  about: RunPerson | null
  /** The response it's about, with its note. */
  response: RunResponse | null
  /** What else there is to say about it. Only the fields that belong to its `type` are there. */
  details: LogDetails
  createdAt: Date
}

export type HistoryPage = {
  /** The latest first. */
  entries: HistoryEntry[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** Who a history row says did it, and who it's about. */
function peopleOf(row: LogRow): { by: Party; about: Party } {
  return {
    by: { userId: row.userId, personId: row.personId, name: row.personName, email: null },
    about: { userId: row.aboutUserId, personId: row.aboutPersonId, name: row.aboutName, email: null }
  }
}

/** Which of a run's history rows the caller can see. */
export async function findVisible(config: Config, context: Context, seen: SeenRun): Promise<(row: LogRow) => boolean> {
  const steps = new Map(seen.steps.map((step) => [step.id, step]))
  const votes = new Map(
    await Promise.all(seen.steps.map(async (step) => [step.id, await seesVotes(config, context, seen, step)] as const))
  )
  return (row) => {
    if (row.stepId !== null && steps.has(row.stepId) && !seen.visible.has(row.stepId)) {
      return false
    }
    return !row.private || (row.stepId !== null && votes.get(row.stepId) === true) || seen.isCaller(peopleOf(row).by)
  }
}

/** What a row says, without anything the caller can't know. */
function detailsFor(row: LogRow, seen: SeenRun): LogDetails {
  const { to, blockedBy, ...details } = row.details
  const step = seen.steps.find(({ id }) => id === row.stepId)
  const next = seen.steps.find(({ number }) => step !== undefined && number === step.number + 1)
  const isHidden = next !== undefined && !seen.visible.has(next.id)
  return {
    ...details,
    ...(to === undefined || isHidden ? {} : { to }),
    ...(blockedBy === undefined || seen.level !== "manage" ? {} : { blockedBy })
  }
}

/** A page of a run's rows the caller can see. A page is only short when it's the last, so none shows what's left out. */
async function readPage(
  { db }: Context,
  runId: string,
  isVisible: (row: LogRow) => boolean,
  { before, limit }: { before: number | null; limit: number }
): Promise<{ rows: LogRow[]; hasMore: boolean }> {
  const rows: LogRow[] = []
  let position = before
  for (;;) {
    const page = await db.findMany<LogRow>({
      model: logModel,
      where: [{ field: "runId", value: runId }],
      sortBy: { field: "number", direction: "desc" },
      after: position === null ? undefined : { number: position },
      limit: limit + 1
    })
    rows.push(...page.filter(isVisible))
    if (rows.length > limit || page.length <= limit) {
      return { rows: rows.slice(0, limit), hasMore: rows.length > limit }
    }
    position = page.at(-1)?.number ?? null
  }
}

/** Describes rows of runs the caller can see the history of. */
export async function describeRows(
  config: Config,
  context: Context,
  rows: readonly LogRow[],
  runs: ReadonlyMap<string, SeenRun>
): Promise<HistoryEntry[]> {
  const [responses, steps] = await Promise.all([
    findIn<ResponseRow>(
      context.db,
      responseModel,
      "id",
      rows.flatMap(({ responseId }) => responseId ?? [])
    ),
    findIn<StepRow>(
      context.db,
      stepModel,
      "id",
      rows.flatMap(({ stepId }) => stepId ?? [])
    )
  ])
  const responsesById = new Map(responses.map((response) => [response.id, response]))
  const stepsById = new Map(steps.map((step) => [step.id, step]))
  const users = await usersById(context, [
    ...rows.flatMap((row) => Object.values(peopleOf(row))),
    ...responses.map(partyOf)
  ])
  return rows.flatMap((row) => {
    const seen = runs.get(row.runId)
    if (!seen) {
      return []
    }
    const isManager = seen.level === "manage"
    const { by, about } = peopleOf(row)
    const step = stepsById.get(row.stepId ?? "")
    const response = responsesById.get(row.responseId ?? "")
    const show = (party: Party) =>
      isSomeone(party) || party.name !== null ? toRunPerson(party, users, isManager) : null
    return {
      id: row.id,
      type: row.type,
      step: step ? { id: step.id, key: step.key, name: seen.plan.steps.get(step.key)?.name ?? step.key } : null,
      person: show(by),
      about: show(about),
      response: response ? toRunResponse(response, users, isManager) : null,
      details: detailsFor(row, seen),
      createdAt: row.createdAt
    }
  })
}

export async function history(
  config: Config,
  context: Context,
  { runId, cursor, limit = limits.page }: RunInput & PageInput
): Promise<HistoryPage> {
  const run = (await findRun(context.db, runId)) ?? unseen(context)
  const [seen] = await seeRuns(config, context, [run])
  if (!seen || (seen.level === "none" && seen.visible.size === 0)) {
    return unseen(context)
  }
  if (seen.level !== "manage" && seen.level !== "all") {
    throw new WorkflowsError("FORBIDDEN", "You can see the steps that asked you, but not the whole history.")
  }
  let before: number | null = null
  if (cursor !== undefined) {
    const last = await context.db.findOne<LogRow>({ model: logModel, where: [{ field: "id", value: cursor }] })
    before = last?.runId === runId ? last.number : refuseInput("That page cursor isn't valid.")
  }
  const isVisible = await findVisible(config, context, seen)
  const { rows, hasMore } = await readPage(context, runId, isVisible, { before, limit })
  return {
    entries: await describeRows(config, context, rows, new Map([[runId, seen]])),
    cursor: hasMore ? (rows.at(-1)?.id ?? null) : null
  }
}
