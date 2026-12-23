import type { Where } from "better-apps"
import type { Config } from "./config.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { refuseInput } from "./errors.js"
import { describeRows, findVisible, type HistoryEntry } from "./history.js"
import { limits } from "./limits.js"
import { findIn, type Context } from "./loadRun.js"
import { requireOrgManager } from "./rules.js"
import { logModel, runModel, type LogRow, type RunRow } from "./schema.js"
import { seeRuns, type SeenRun, type WorkflowRun } from "./viewRuns.js"

/** One thing that happened in an organization, with the run it happened to. */
export type OrganizationEntry = HistoryEntry & {
  run: Pick<WorkflowRun, "id" | "subjectType" | "subjectId" | "spot" | "flow" | "name" | "version" | "title">
}

export type OrganizationHistoryPage = {
  /** The latest first. */
  entries: OrganizationEntry[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** The input of `organizationHistory`. Dates arrive from a browser as ISO strings. */
export type OrganizationHistoryInput = {
  /** The first moment to include. */
  from?: Date | undefined
  /** The first moment after it to leave out. */
  to?: Date | undefined
  /** The organization, for server code. */
  orgId?: string | null | undefined
  cursor?: string | undefined
  /** 20 by default, at most 50. */
  limit?: number | undefined
}

/** What the rows sort by. Those of one change share a time, so the run and its own number put them in order. */
type Position = Pick<LogRow, "createdAt" | "runId" | "number">

function toCursor({ createdAt, runId, number }: Position): string {
  return encodeCursor(createdAt, `${number}/${runId}`)
}

function fromCursor(cursor: string): Position {
  const { time, id } = decodeCursor(cursor)
  const [number = "", runId = ""] = id.split("/")
  return /^\d+$/.test(number) && runId !== ""
    ? { createdAt: time, runId, number: Number(number) }
    : refuseInput("That page cursor isn't valid.")
}

function describeSubject({ id, subjectType, subjectId, spot, flow, definition, version, title }: RunRow) {
  return { id, subjectType, subjectId, spot: spot || null, flow, name: definition.name, version, title }
}

/** Everything that has happened to an organization's runs, for its admins, such as for an export. */
export async function organizationHistory(
  config: Config,
  context: Context,
  input: OrganizationHistoryInput = {}
): Promise<OrganizationHistoryPage> {
  const { from, to, cursor, limit = limits.page } = input
  const orgId = await requireOrgManager(config, context, input.orgId)
  const where: Where[] = [
    { field: "orgId", value: orgId },
    ...(from ? [{ field: "createdAt", operator: "gte" as const, value: from }] : []),
    ...(to ? [{ field: "createdAt", operator: "lt" as const, value: to }] : [])
  ]
  const seen = new Map<string, SeenRun>()
  const isVisible = new Map<string, (row: LogRow) => boolean>()
  const lookAt = async (rows: readonly LogRow[]) => {
    const ids = rows.map(({ runId }) => runId).filter((id) => !seen.has(id))
    for (const one of await seeRuns(config, context, await findIn<RunRow>(context.db, runModel, "id", ids))) {
      seen.set(one.run.id, one)
      isVisible.set(one.run.id, await findVisible(config, context, one))
    }
  }

  const found: LogRow[] = []
  let position = cursor === undefined ? undefined : fromCursor(cursor)
  // A page is only short when it's the last, so none shows that a vote in a closed one is left out.
  for (;;) {
    const rows = await context.db.findMany<LogRow>({
      model: logModel,
      where,
      sortBy: [
        { field: "createdAt", direction: "desc" },
        { field: "runId", direction: "desc" },
        { field: "number", direction: "desc" }
      ],
      after: position,
      limit: limit + 1
    })
    await lookAt(rows)
    found.push(...rows.filter((row) => isVisible.get(row.runId)?.(row)))
    const last = rows.at(-1)
    if (found.length > limit || rows.length <= limit || !last) {
      break
    }
    position = { createdAt: last.createdAt, runId: last.runId, number: last.number }
  }
  const page = found.slice(0, limit)
  const entries = await describeRows(config, context, page, seen)
  const last = page.at(-1)
  return {
    entries: entries.flatMap((entry, index) => {
      const run = seen.get(page[index]?.runId ?? "")?.run
      return run ? [{ ...entry, run: describeSubject(run) }] : []
    }),
    cursor: found.length > limit && last ? toCursor(last) : null
  }
}
