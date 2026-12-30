import { largestPage, readPage, type PageRequest, type Where } from "better-apps"
import { identifyCaller, rolesIn } from "./caller.js"
import type { Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { limits } from "./limits.js"
import { findIn, type Context } from "./loadRun.js"
import type { PageInput } from "./options.js"
import { isSomeone, type Party } from "./people.js"
import { assignmentModel, runModel, type AssignmentRow, type RunRow } from "./schema.js"
import { isVisible, seeRuns, viewSeenRuns, type RunAndViewer } from "./viewRuns.js"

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

const byDeadline = (a: AssignmentRow, b: AssignmentRow) =>
  a.dueBy.getTime() - b.dueBy.getTime() || (a.stepId < b.stepId ? -1 : Number(a.stepId > b.stepId))

type Asked = Parameters<NonNullable<PageRequest<AssignmentRow>["read"]>>[0]

/** The next steps that may be waiting on someone, by deadline, from every place their work can be. */
async function findSteps(
  { db }: Context,
  sources: readonly Source[],
  { after, limit }: Asked
): Promise<AssignmentRow[]> {
  const found = await Promise.all(
    sources.map(async (where) =>
      db.findMany<AssignmentRow>({
        model: assignmentModel,
        where: [...where, { field: "open", value: true }],
        // A step can ask someone more than once, and the next page starts after all of that.
        distinct: "stepId",
        sortBy: [
          { field: "dueBy", direction: "asc" },
          { field: "stepId", direction: "asc" }
        ],
        after: after && { dueBy: after.dueBy, stepId: after.stepId },
        limit
      })
    )
  )
  const steps = new Map(
    found
      .flat()
      .sort(byDeadline)
      .map((row) => [row.stepId, row])
  )
  return [...steps.values()].slice(0, limit)
}

export type InboxPage = {
  /** The soonest deadline first. */
  items: RunAndViewer[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** Reads what's waiting on the caller, the soonest deadline first, leaving out what doesn't need them any more. */
export async function inbox(
  config: Config,
  context: Context,
  { orgId, cursor, limit }: InboxOrg & PageInput = {}
): Promise<InboxPage> {
  const sources = await sourcesFor(context, orgId)
  const show = async (rows: readonly AssignmentRow[]) => {
    const ids = [...new Set(rows.map(({ runId }) => runId))]
    const seen = await seeRuns(config, context, await findIn<RunRow>(context.db, runModel, "id", ids))
    const views = await viewSeenRuns(config, context, seen)
    const needed = new Map(
      seen.flatMap(({ run, asking, met }, index) => {
        const view = views[index]
        const isNeeded = asking.some(({ requirement }) => !met.has(requirement))
        return isVisible(view) && view.viewer.canRespond && isNeeded ? [[run.id, view] as const] : []
      })
    )
    return rows.map(({ runId }) => needed.get(runId) ?? null)
  }
  return readPage<AssignmentRow, RunAndViewer>(context.db, {
    model: assignmentModel,
    sortBy: [
      { field: "dueBy", direction: "asc" },
      { field: "stepId", direction: "asc" }
    ],
    cursor,
    limit,
    read: async (page) => findSteps(context, sources, page),
    show
  })
}

/** How much is waiting on the caller, up to 100, for a badge such as "99+". */
export async function inboxCount(
  config: Config,
  context: Context,
  input: InboxOrg | undefined
): Promise<{ count: number }> {
  const { items } = await inbox(config, context, { orgId: input?.orgId, limit: largestPage })
  return { count: items.length }
}
