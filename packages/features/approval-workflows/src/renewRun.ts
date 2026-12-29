import type { Config } from "./config.js"
import { WorkflowsError } from "./errors.js"
import { inputs } from "./inputs.js"
import { findRun, loadAround, type Context } from "./loadRun.js"
import type { RunInput, StartInput } from "./options.js"
import { starterOf, toPerson } from "./people.js"
import { requireStarter, runHook, unseen, versionNow } from "./rules.js"
import type { RunRow } from "./schema.js"
import { startOne } from "./startRun.js"
import { seeRuns, stateNow, type RunAndViewer } from "./viewRuns.js"

/** What a run was started with, for starting one like it. It's about the record as it is now, when the app says so. */
async function startAgain(config: Config, { author, trusted }: Context, run: RunRow): Promise<StartInput> {
  const { subjectType, subjectId, spot, flow, title, givenData, approvers } = run
  const current = await versionNow(config, run)
  const version = current === undefined ? run.version : current
  // Server code that names nobody renews it for whoever started it.
  const starter = trusted && !author && !run.starterLeft ? toPerson(starterOf(run)) : null
  return {
    subjectType,
    subjectId,
    flow,
    approvers,
    spot: spot || undefined,
    version: version ?? undefined,
    title: title ?? undefined,
    data: givenData ?? undefined,
    starter: starter ?? undefined
  }
}

/** Starts a run like one that was approved. The old approval stands until the new run is decided, or its time runs out. */
export async function renew(config: Config, context: Context, input: RunInput): Promise<RunAndViewer> {
  const run = (await findRun(context.db, input.runId)) ?? unseen(context)
  const [seen] = await seeRuns(config, context, [run])
  if (!seen || seen.level === "none") {
    return unseen(context)
  }
  const { subjectType, subjectId, spot, flow } = run
  await requireStarter(config, context, { subjectType, subjectId, spot, flow })
  const state = stateNow(run, context.now)
  if (state === "running") {
    throw new WorkflowsError("CONFLICT", "This hasn't been approved yet.")
  }
  if (state !== "approved" && state !== "lapsed") {
    throw new WorkflowsError("CLOSED", "Only an approval can be renewed.")
  }
  await runHook(
    config.options.hooks?.before?.renew,
    { input, author: context.author, context, loaded: await loadAround(context.db, run) },
    inputs.run
  )
  return startOne(config, context, await startAgain(config, context, run), { renews: run })
}
