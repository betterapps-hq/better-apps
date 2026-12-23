import type { Identity } from "better-apps"
import { countStep } from "./countStep.js"
import { decideStep } from "./decideStep.js"
import { definitionAt, type LoadedRun } from "./loadRun.js"
import type { StepRow } from "./schema.js"

export function isPastDue(step: StepRow, now: Date): boolean {
  return step.dueAt !== null && step.dueAt.getTime() <= now.getTime()
}

/**
 * Whether a step's deadline has ended it, even before the event that says so is delivered. At a step the deadline leaves
 * open, people can still respond.
 */
export async function isEndedByDeadline(
  identity: Identity,
  loaded: Omit<LoadedRun, "step"> & { step: StepRow },
  now: Date
): Promise<boolean> {
  if (!isPastDue(loaded.step, now)) {
    return false
  }
  const { asked } = await countStep(identity, loaded)
  const outcome = decideStep(definitionAt(loaded.plan, loaded.step), asked, true)
  return outcome !== "open" && outcome !== "blocked"
}
