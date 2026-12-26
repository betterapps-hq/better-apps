import type { Where } from "better-apps"
import { identifyCaller, rolesIn } from "./caller.js"
import type { Config } from "./config.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { limits } from "./limits.js"
import { findIn, type Context } from "./loadRun.js"
import type { PageInput } from "./options.js"
import { isSomeone, type Party } from "./people.js"
import { assignmentModel, runModel, type AssignmentRow, type RunRow } from "./schema.js"
import { isVisible, seeRuns, viewSeenRuns, type RunAndViewer } from "./viewRuns.js"

/** The most rows an inbox reads to fill a page, since a role's rows can be answered already. */
const maxReads = 10

type Source = readonly Where[]

/** Whose roles count, for server code that names a user, since a user can have some in several organizations. */
export type InboxOrg = {
  /** The organization the user's roles are read in, or `null` for records that belong to none. */
  orgId?: string | null | undefined
}

/** The organization whose roles count for the caller: the one they're acting in, or the one server code names. */
function orgFor({ trusted, actor }: Context, { userId }: Party, orgId: string | null | undefined): string {
  if (!trusted) {
    return orgId === undefined
      ? (actor?.orgId ?? "")
      : refuseInput("Only the app's server can say which organization's roles count.")
  }
  if (userId !== null && orgId === undefined) {
    refuseInput("Say which organization's roles count for this user, as `orgId`, or `null` for none.")
  }
  return orgId ?? ""
}

/** Where a person's work can be waiting: their user id, their address and their roles. */
async function sourcesFor(context: Context, given: string | null | undefined): Promise<Source[]> {
  if (!context.trusted && !context.actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to see what's waiting on you.")
  }
  const caller = await identifyCaller(context, { subjectType: "", subjectId: "" })
  const { party } = caller
  if (!isSomeone(party)) {
    refuseInput("Name whose inbox to read, as the call's `author`.")
  }
  const personIds = [...new Set([party.personId, party.email].filter((id) => id !== null))]
  const orgId = orgFor(context, party, given)
  const roles = await rolesIn(context, caller, orgId)
  return [
    ...(party.userId === null ? [] : [[{ field: "userId", value: party.userId }]]),
    ...(personIds.length === 0 ? [] : [[{ field: "personId", operator: "in" as const, value: personIds }]]),
    ...(roles.length === 0
      ? []
      : [
          [
            { field: "orgId", value: orgId },
            { field: "role", operator: "in" as const, value: roles.slice(0, limits.people) }
          ]
        ])
  ]
}

type Position = { time: Date; id: string }

const byPosition = (a: AssignmentRow, b: AssignmentRow) =>
  a.dueBy.getTime() - b.dueBy.getTime() || (a.stepId < b.stepId ? -1 : Number(a.stepId > b.stepId))

/** The next steps that may be waiting on someone, by deadline, from every place their work can be. */
async function nextRows(
  context: Context,
  sources: readonly Source[],
  after: Position | undefined,
  limit: number
): Promise<{ rows: AssignmentRow[]; hasMore: boolean }> {
  const pages = await Promise.all(
    sources.map(async (where) =>
      context.db.findMany<AssignmentRow>({
        model: assignmentModel,
        where: [...where, { field: "open", value: true }],
        // A step can ask someone more than once, and a page starts after all of a step's rows.
        sortBy: [
          { field: "dueBy", direction: "asc" },
          { field: "stepId", direction: "asc" }
        ],
        after: after && { dueBy: after.time, stepId: after.id },
        limit: limit + 1
      })
    )
  )
  // A place that has more is only known up to its last row, so nothing after that can go on this page.
  const ends = pages.flatMap((page) => (page.length > limit ? (page.at(-1) ?? []) : []))
  const known = pages.flat().filter((row) => ends.every((end) => byPosition(row, end) <= 0))
  const rows = [...new Map(known.sort(byPosition).map((row) => [row.stepId, row])).values()]
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit || ends.length > 0 }
}

export type InboxPage = {
  /** The soonest deadline first. A page can be short or empty while there's still a `cursor`, so follow that. */
  items: RunAndViewer[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** Reads what's waiting on the caller, oldest deadline first, leaving out what doesn't need them any more. */
async function readInbox(
  config: Config,
  context: Context,
  { orgId, after, limit }: InboxOrg & { after: Position | undefined; limit: number }
): Promise<InboxPage> {
  const sources = await sourcesFor(context, orgId)
  const items: RunAndViewer[] = []
  let position = after
  for (let reads = 0; reads < maxReads; reads += 1) {
    const { rows, hasMore } = await nextRows(context, sources, position, limit)
    const runs = await findIn<RunRow>(
      context.db,
      runModel,
      "id",
      rows.map(({ runId }) => runId)
    )
    const byId = new Map(runs.map((run) => [run.id, run]))
    const ordered = rows.flatMap((row) => {
      const run = byId.get(row.runId)
      return run ? [{ row, run }] : []
    })
    const seen = await seeRuns(
      config,
      context,
      ordered.map(({ run }) => run)
    )
    const views = await viewSeenRuns(config, context, seen)
    for (const [index, { row }] of ordered.entries()) {
      const view = views[index]
      const isNeeded = seen[index]?.asking.some(({ requirement }) => !seen[index]?.met.has(requirement)) ?? false
      position = { time: row.dueBy, id: row.stepId }
      if (isVisible(view) && view.viewer.canRespond && isNeeded) {
        items.push(view)
      }
      if (items.length === limit) {
        const isLast = index === ordered.length - 1 && !hasMore
        return { items, cursor: isLast ? null : encodeCursor(position.time, position.id) }
      }
    }
    if (!hasMore) {
      return { items, cursor: null }
    }
  }
  return { items, cursor: position ? encodeCursor(position.time, position.id) : null }
}

export async function inbox(
  config: Config,
  context: Context,
  input: (InboxOrg & PageInput) | undefined
): Promise<InboxPage> {
  const after = input?.cursor === undefined ? undefined : decodeCursor(input.cursor)
  return readInbox(config, context, { orgId: input?.orgId, after, limit: input?.limit ?? limits.page })
}

/** How much is waiting on the caller, up to 100, for a badge such as "99+". */
export async function inboxCount(
  config: Config,
  context: Context,
  input: InboxOrg | undefined
): Promise<{ count: number }> {
  let count = 0
  let cursor: string | null = null
  do {
    const after: Position | undefined = cursor === null ? undefined : decodeCursor(cursor)
    const page: InboxPage = await readInbox(config, context, {
      orgId: input?.orgId,
      after,
      limit: limits.maxPage
    })
    count += page.items.length
    ;({ cursor } = page)
  } while (cursor !== null && count < limits.inboxCount)
  return { count: Math.min(count, limits.inboxCount) }
}
