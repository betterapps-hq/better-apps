import { block, findNextPlace, goToPlace, outcomeOf } from "./advanceRun.js"
import { AppCodeError } from "./appCode.js"
import type { WorkflowsEventData } from "./events.js"
import { findRun, isPrivateVote, type Engine } from "./loadRun.js"
import { responseModel, type ResponseRow } from "./schema.js"
import { updateRun } from "./updateRun.js"

/**
 * Works out where a decided step leads, after the app's code failed. An error is thrown again, so core retries it and
 * reports it. The last event says what failed to the admins instead, and the others keep trying.
 */
export async function continueRun(
  engine: Engine,
  { runId, stepId, isLast }: WorkflowsEventData["run.check"]
): Promise<void> {
  if (!(await findRun(engine.db, runId))) {
    return
  }
  await updateRun(engine, runId, async (draft) => {
    const { step, run } = draft
    const outcome = step && outcomeOf(step.state)
    if (run.state !== "running" || step?.id !== stepId || !outcome) {
      return
    }
    const response =
      step.responseId === null
        ? null
        : await engine.db.findOne<ResponseRow>({
            model: responseModel,
            where: [{ field: "id", value: step.responseId }]
          })
    draft.isPrivate = response !== null && isPrivateVote(draft.plan, step, response)
    try {
      goToPlace(draft, await findNextPlace(draft, step, outcome, response), response)
    } catch (error) {
      if (!(error instanceof AppCodeError)) {
        throw error
      }
      if (!isLast) {
        throw error.cause ?? error
      }
      block(draft, error.blockedBy)
    }
  })
}
