import { settle } from "./advanceRun.js"
import { findWaiting } from "./countStep.js"
import { isPastDue } from "./deadlines.js"
import type { WorkflowsEventData } from "./events.js"
import { hasClosedVote, type Engine } from "./loadRun.js"
import { changeOnce, deadlineEvents, findReminders, schedule } from "./schedule.js"
import type { StepRow } from "./schema.js"
import { eventStep, eventWaiting, note, tell, type Draft } from "./updateRun.js"

/** Says who a step still waits on, before its deadline or after. */
async function remind(draft: Draft, step: StepRow, dueAt: string, reminder: number): Promise<void> {
  const type = reminder === 0 ? "step.dueSoon" : "step.overdue"
  const waiting = await findWaiting(draft.engine.identity, { ...draft, step })
  note(draft, type, { step, details: { dueAt, reminder } })
  tell(draft, type, {
    step: { ...eventStep(draft, step), ...eventWaiting(waiting) },
    closed: hasClosedVote(draft.plan, step)
  })
}

/**
 * Handles `step.due`: a reminder that a step's deadline is near, the deadline itself, or a reminder that it has passed. It
 * does nothing once the step has ended or its deadline has changed.
 */
export async function passDeadline(
  engine: Engine,
  { runId, stepId, dueAt, reminder }: WorkflowsEventData["step.due"]
): Promise<void> {
  await changeOnce(engine, runId, async (draft) => {
    const { run, step } = draft
    const isCurrent = run.state === "running" && step?.id === stepId && step.state === "open"
    if (!isCurrent || step.dueAt?.toISOString() !== dueAt) {
      return
    }
    if ((await findReminders(engine.db, step)).includes(reminder)) {
      return
    }
    if (reminder === 0) {
      if (!isPastDue(step, engine.now)) {
        await remind(draft, step, dueAt, reminder)
      }
      return
    }
    if ((await settle(draft, step, { isDue: true, response: null })) === "open") {
      await remind(draft, step, dueAt, reminder)
      schedule(draft, deadlineEvents(draft.plan, step, engine.now, reminder))
    }
  })
}
