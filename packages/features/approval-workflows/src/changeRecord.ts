import type { Where } from "better-apps"
import { closeStep, firstPlaceOf, goToPlace, preparePlace } from "./advanceRun.js"
import { appCodeFor, runInfo } from "./appCode.js"
import { rulesFor, type Config } from "./config.js"
import { refuseInput } from "./errors.js"
import { checkFacts, findFlow } from "./findFlow.js"
import { engineOf, findIn, type Context } from "./loadRun.js"
import { changeRun } from "./moveRun.js"
import type { ChangedInput } from "./options.js"
import { runModel, type RunRow } from "./schema.js"
import { note, tell, updateRun, type Draft } from "./updateRun.js"
import { isVisible, viewRuns, type WorkflowRun } from "./viewRuns.js"

/** JSON with every object's keys in order, so the same facts always look the same. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner
  )
}

type Change = Pick<ChangedInput, "version" | "title"> & { facts?: Pick<RunRow, "data" | "givenData"> | undefined }

/** Which parts of a change are new to a run. One without a version is about its record however that changes. */
function whatIsNew(run: RunRow, { version, title, facts }: Change): ("version" | "title" | "data")[] {
  return [
    ...(version !== undefined && run.version !== null && version !== run.version ? (["version"] as const) : []),
    ...(title !== undefined && title !== run.title ? (["title"] as const) : []),
    ...(facts !== undefined && sortedJson(facts.data) !== sortedJson(run.data) ? (["data"] as const) : [])
  ]
}

/** Changes a run to match its record, and sends it back when people would be approving something they haven't seen. */
async function applyChange(draft: Draft, change: Change): Promise<void> {
  const { run, step, plan, engine } = draft
  const isNew = run.state === "running" ? whatIsNew(run, change) : []
  if (isNew.length === 0) {
    return
  }
  const { version = run.version, title = run.title, facts } = change
  Object.assign(run, { title, ...facts, version: run.version === null ? null : version })
  const isOnlyTitle = isNew.every((part) => part === "title")
  const move =
    isOnlyTitle || !step
      ? null
      : await changeRun(
          plan,
          {
            step: step.key,
            isOpen: step.state === "open",
            progress: run.progress,
            keepPlace: run.definition.keepPlace ?? false
          },
          appCodeFor(engine.config, runInfo(run)).ask
        )
  const next = move && move.at !== "same" ? await preparePlace(draft, move) : null
  note(draft, "run.updated", { step, details: { changed: isNew, version: run.version, wentBack: next !== null } })
  tell(draft, "run.updated", { changed: isNew, title: run.title, data: run.data, wentBack: next !== null })
  if (move?.at === "same") {
    run.progress = move.progress
  }
  if (next) {
    if (step?.state === "open") {
      closeStep(draft, step, { state: "cancelled", to: firstPlaceOf(next) })
    }
    goToPlace(draft, next)
  }
}

/**
 * Says that a record has changed. Every open run on it goes back to its first step, unless its flow keeps its place or the
 * people it's waiting on are the ones making the changes. Calling it again with the same change does nothing.
 */
export async function changed(
  config: Config,
  context: Context,
  { subjectType, subjectId, spot, flow, version, title, data }: ChangedInput
): Promise<{ runs: WorkflowRun[] }> {
  rulesFor(config, subjectType)
  if (flow === undefined && (data !== undefined || title !== undefined)) {
    refuseInput("Name the `flow` that this `data` or `title` is for.")
  }
  if (version === undefined && data === undefined && title === undefined) {
    refuseInput("Say what changed: the `version`, `data` or `title`.")
  }
  const facts =
    flow === undefined || data === undefined
      ? undefined
      : await checkFacts(findFlow(config, { subjectType, flow }), data)
  const where: Where[] = [
    { field: "subjectType", value: subjectType },
    { field: "subjectId", value: subjectId },
    { field: "state", value: "running" },
    ...(spot === undefined ? [] : [{ field: "spot", value: spot }]),
    ...(flow === undefined ? [] : [{ field: "flow", value: flow }])
  ]
  const open = await context.db.findMany<RunRow>({ model: runModel, where })
  const errors: unknown[] = []
  for (const { id } of open) {
    try {
      await updateRun(engineOf(config, context), id, async (draft) => applyChange(draft, { version, title, facts }))
    } catch (error) {
      errors.push(error)
    }
  }
  // The others have still changed, and calling this again only changes the ones that couldn't.
  if (errors.length > 0) {
    throw errors[0]
  }
  const now = await findIn<RunRow>(
    context.db,
    runModel,
    "id",
    open.map(({ id }) => id)
  )
  return { runs: (await viewRuns(config, context, now)).filter(isVisible).map(({ run }) => run) }
}
