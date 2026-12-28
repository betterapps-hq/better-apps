import type { EventHandlers, SubjectRef, Where } from "better-apps"
import { cancelDraft } from "./cancelRun.js"
import { rulesFor, type Config } from "./config.js"
import type { workflowsEvents } from "./events.js"
import type { FollowData } from "./events.js"
import { engineFor, engineOf, findIn, type Context, type Engine } from "./loadRun.js"
import { runQueries, shareOf, type Share } from "./queries.js"
import { assignmentModel, flowModel, logModel, responseModel, runModel, stepModel, type RunRow } from "./schema.js"
import { findLatest, runKey } from "./startRun.js"
import { eventRun, keepRunInEvents, note, tell, updateRun, type Draft } from "./updateRun.js"

/** Whether a removal is done. Each call does a bounded part, so an app calls again until it is. */
export type RemovalStep = { done: boolean }

/** The most runs one call removes, in a few queries whatever their number, and the most it looks at to move. */
const removedPerStep = 50
const movedPerStep = 10

/** What removing a page of runs takes: finding it, five deletes, and the events. */
const removalQueries = 12

/** How many of comments' records one delivery looks for runs on, in a query for each 90 of them. */
const followedPerDelivery = 900

type Store = Pick<Engine, "db" | "emit">

const onRecord = ({ subjectType, subjectId }: SubjectRef): Where[] => [
  { field: "subjectType", value: subjectType },
  { field: "subjectId", value: subjectId }
]

/** Removes a page of runs with everything under them. */
async function removeRuns({ db, emit }: Store, where: readonly Where[], events: () => void): Promise<RemovalStep> {
  const runs = await db.findMany<RunRow>({
    model: runModel,
    where,
    sortBy: { field: "id", direction: "asc" },
    limit: removedPerStep
  })
  const done = runs.length < removedPerStep
  for (const run of runs) {
    emit("run.removed", { run: eventRun(run) })
  }
  if (done) {
    events()
  }
  if (runs.length > 0) {
    const ids = runs.map(({ id }) => id)
    await db.batch([
      ...[logModel, responseModel, assignmentModel, stepModel].map((model) => ({
        type: "deleteMany" as const,
        model,
        where: [{ field: "runId", operator: "in" as const, value: ids }]
      })),
      { type: "deleteMany", model: runModel, where: [{ field: "id", operator: "in", value: ids }] }
    ])
  }
  return { done }
}

/** Removes a record's runs, open or not. */
export async function removeSubject(config: Config, context: Context, ref: SubjectRef): Promise<RemovalStep> {
  const { subjectType, subjectId } = ref
  rulesFor(config, subjectType)
  return removeRuns(context, onRecord(ref), () => context.emit("subject.removed", { subjectType, subjectId }))
}

/** Removes an organization's flows and runs. */
export async function removeOrganization(
  _config: Config,
  context: Context,
  { orgId }: { orgId: string }
): Promise<RemovalStep> {
  const where: Where[] = [{ field: "orgId", value: orgId }]
  await context.db.deleteMany({ model: flowModel, where })
  return removeRuns(context, where, () => context.emit("organization.removed", { orgId }))
}

/** Puts a run under another organization, behind any the record has there already. */
async function moveDraft(draft: Draft, toOrgId: string): Promise<void> {
  const { run, engine } = draft
  if (run.orgId === toOrgId) {
    return
  }
  if (run.state === "running") {
    cancelDraft(draft)
    // The organization whose approval it was hears that it's cancelled, and the new one only that it has it now.
    keepRunInEvents(draft)
  }
  const fromOrgId = run.orgId || null
  const latestKey = await runKey(toOrgId, run)
  const [latest, [oldest]] = await Promise.all([
    findLatest(engine, latestKey),
    engine.db.findMany<RunRow>({
      model: runModel,
      where: [
        ...onRecord(run),
        { field: "flow", value: run.flow },
        { field: "spot", value: run.spot },
        { field: "orgId", value: toOrgId }
      ],
      sortBy: { field: "number", direction: "asc" },
      limit: 1
    })
  ])
  run.orgId = toOrgId
  run.number = oldest ? oldest.number - 1 : run.number
  draft.writes.push(
    {
      type: "updateMany",
      model: runModel,
      where: [{ field: "id", value: run.id }],
      update: { latestKey: latest ? null : latestKey }
    },
    ...[assignmentModel, responseModel, logModel].map((model) => ({
      type: "updateMany" as const,
      model,
      where: [{ field: "runId", value: run.id }],
      update: { orgId: toOrgId }
    }))
  )
  note(draft, "run.moved")
  tell(draft, "run.moved", { fromOrgId })
}

async function moveRuns({ engine, hasRoomFor }: Share, ref: SubjectRef, toOrgId: string): Promise<RemovalStep> {
  // The newest first, so each goes behind the ones that have already moved.
  const runs = await engine.db.findMany<RunRow>({
    model: runModel,
    where: [...onRecord(ref), { field: "orgId", operator: "ne", value: toOrgId }],
    sortBy: [
      { field: "startedAt", direction: "desc" },
      { field: "number", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    limit: movedPerStep
  })
  for (const { id } of runs) {
    if (!hasRoomFor(runQueries)) {
      return { done: false }
    }
    await updateRun(engine, id, async (draft) => moveDraft(draft, toOrgId))
  }
  return { done: runs.length < movedPerStep }
}

/** Moves a record's runs to the organization it's in now, and cancels the open ones. */
export async function moveSubject(
  config: Config,
  context: Context,
  { toOrgId, ...ref }: SubjectRef & { toOrgId: string | null }
): Promise<RemovalStep> {
  rulesFor(config, ref.subjectType)
  return moveRuns(shareOf(engineOf(config, context)), ref, toOrgId ?? "")
}

/** The subject types comments declares for its own records. */
const commentTypes = { thread: "comments.thread", comment: "comments.comment" } as const

type ThreadData = { thread: { id: string }; commentIds?: string[] }

/** What runs need from comments' events. Workflows never import comments. */
type CommentsData = {
  "comment.deleted": { comment: { id: string } }
  "thread.deleted": ThreadData
  "thread.moved": ThreadData
}

/** Which of some records have runs. */
async function withRuns(db: Engine["db"], records: readonly SubjectRef[]): Promise<SubjectRef[]> {
  const lists = await Promise.all(
    Object.values(commentTypes).map(async (subjectType) => {
      const ids = records.filter((one) => one.subjectType === subjectType).map(({ subjectId }) => subjectId)
      const runs = await findIn<RunRow>(db, runModel, "subjectId", ids, [{ field: "subjectType", value: subjectType }])
      return [...new Set(runs.map(({ subjectId }) => subjectId))].map((subjectId) => ({ subjectType, subjectId }))
    })
  )
  return lists.flat()
}

/** Removes or moves the runs of comments' records with them, and leaves what's too much for one delivery to the next. */
export async function follow(given: Engine, { records, moved }: FollowData): Promise<void> {
  const share = shareOf(given)
  const { engine, hasRoomFor } = share
  const left = await withRuns(engine.db, records.slice(0, followedPerDelivery))
  const follows = async (ref: SubjectRef): Promise<RemovalStep> => {
    if (!moved) {
      return removeRuns(engine, onRecord(ref), () => engine.emit("subject.removed", ref))
    }
    // Where it is now, which may be no organization, so an event that comes late can't move them back.
    return moveRuns(share, ref, (await engine.subjects.getOrgId(ref, null)) ?? "")
  }
  // Finding a moved record's organization and its runs takes two more.
  const needed = moved ? runQueries + 2 : removalQueries
  for (let ref = left[0]; ref && hasRoomFor(needed); ref = left[0]) {
    if ((await follows(ref)).done) {
      left.shift()
    }
  }
  const rest = [...left, ...records.slice(followedPerDelivery)]
  if (rest.length > 0) {
    // With its own event's removal, so a crash can't leave two of them going.
    engine.emit("comments.follow", { records: rest, moved }, { author: null, later: true })
  }
}

/** Keeps up with comments when its threads or comments can have runs: they go with one that's deleted, and move with one. */
export function commentHandlers(config: Config): EventHandlers<CommentsData, typeof workflowsEvents> | null {
  const { subjects } = config.options
  const canHaveRuns = (type: string) => Object.hasOwn(subjects, type)
  if (!Object.values(commentTypes).some(canHaveRuns)) {
    return null
  }
  const recordsOf = (threadIds: readonly string[], commentIds: readonly string[] = []): SubjectRef[] =>
    [
      ...threadIds.map((subjectId) => ({ subjectType: commentTypes.thread, subjectId })),
      ...commentIds.map((subjectId) => ({ subjectType: commentTypes.comment, subjectId }))
    ].filter(({ subjectType }) => canHaveRuns(subjectType))
  return {
    "comment.deleted": async (event, context) => {
      const { comment } = event.data
      await follow(engineFor(config, event, context), { records: recordsOf([], [comment.id]), moved: false })
    },
    "thread.deleted": async (event, context) => {
      const { thread, commentIds } = event.data
      await follow(engineFor(config, event, context), { records: recordsOf([thread.id], commentIds), moved: false })
    },
    "thread.moved": async (event, context) => {
      const { thread, commentIds } = event.data
      await follow(engineFor(config, event, context), { records: recordsOf([thread.id], commentIds), moved: true })
    }
  }
}
