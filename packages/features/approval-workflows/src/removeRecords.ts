import type { EventHandler, SubjectRef, Where } from "better-apps"
import { cancelDraft } from "./cancelRun.js"
import { rulesFor, type Config } from "./config.js"
import { engineFor, engineOf, type Context, type Engine } from "./loadRun.js"
import { assignmentModel, flowModel, logModel, responseModel, runModel, stepModel, type RunRow } from "./schema.js"
import { findLatest, runKey } from "./startRun.js"
import { eventRun, note, updateRun, type Draft } from "./updateRun.js"

/** Whether a removal is done. Each call does a bounded part, so an app calls again until it is. */
export type RemovalStep = { done: boolean }

/** The most runs one call removes, and moves, which takes a few queries for each. */
const removedPerStep = 50
const movedPerStep = 20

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
  }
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
}

async function moveRuns(engine: Engine, ref: SubjectRef, toOrgId: string): Promise<RemovalStep> {
  // The newest first, so each goes behind the ones that have already moved.
  const runs = await engine.db.findMany<RunRow>({
    model: runModel,
    where: [...onRecord(ref), { field: "orgId", operator: "ne", value: toOrgId }],
    sortBy: [
      { field: "startedAt", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    limit: movedPerStep
  })
  for (const { id } of runs) {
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
  return moveRuns(engineOf(config, context), ref, toOrgId ?? "")
}

/** The subject types comments declares for its own records. */
const commentTypes = { thread: "comments.thread", comment: "comments.comment" } as const

type ThreadData = { thread: { id: string; orgId: string }; commentIds?: string[] }

async function untilDone(step: () => Promise<RemovalStep>): Promise<void> {
  while (!(await step()).done) {
    // Each step removes or moves what it read, so the next reads what's left.
  }
}

/** Keeps up with comments when its threads or comments can have runs: they go with one that's deleted, and move with one. */
export function commentHandlers(config: Config): Record<string, EventHandler> | null {
  const { subjects } = config.options
  const withRuns = (type: string) => Object.hasOwn(subjects, type)
  if (!Object.values(commentTypes).some(withRuns)) {
    return null
  }
  const recordsOf = (threadIds: readonly string[], commentIds: readonly string[] = []): SubjectRef[] =>
    [
      ...threadIds.map((subjectId) => ({ subjectType: commentTypes.thread, subjectId })),
      ...commentIds.map((subjectId) => ({ subjectType: commentTypes.comment, subjectId }))
    ].filter(({ subjectType }) => withRuns(subjectType))
  const removeAll = async (store: Store, refs: readonly SubjectRef[]) => {
    for (const ref of refs) {
      await untilDone(async () => removeRuns(store, onRecord(ref), () => store.emit("subject.removed", ref)))
    }
  }
  return {
    "comment.deleted": async (event, context) => {
      const { comment } = event.data as { comment: { id: string } }
      await removeAll(context, recordsOf([], [comment.id]))
    },
    "thread.deleted": async (event, context) => {
      const { thread, commentIds } = event.data as ThreadData
      await removeAll(context, recordsOf([thread.id], commentIds))
    },
    "thread.moved": async (event, context) => {
      const { thread, commentIds } = event.data as ThreadData
      const engine = engineFor(config, event, context)
      for (const ref of recordsOf([thread.id], commentIds)) {
        // Where it is now, so an event that comes late can't move them back.
        const orgId = (await context.subjects.getOrgId(ref, null)) ?? thread.orgId
        await untilDone(async () => moveRuns(engine, ref, orgId))
      }
    }
  }
}
