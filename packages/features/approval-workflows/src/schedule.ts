import type { DatabaseAdapter } from "better-apps"
import type { WorkflowsEventData } from "./events.js"
import { definitionAt, findRun, loadAround, type Engine, type LoadedRun } from "./loadRun.js"
import { logModel, type LogRow, type RunRow, type StepRow } from "./schema.js"
import { plan as planEvent, updateRun, type Draft } from "./updateRun.js"

/** How often whoever a step waits on hears that it's overdue. */
const maxReminders = 10

/** How long a run whose next step can't be worked out waits before it needs an admin. */
const checkForMs = 2 * 60_000

/** An event workflows hold for themselves until it's due. An extra copy of one does nothing. */
type Later = {
  [Type in "step.due" | "run.lapse" | "run.check"]: { type: Type; data: WorkflowsEventData[Type]; at: Date }
}["step.due" | "run.lapse" | "run.check"]

/** The time `seconds` before a date, when that's still ahead. */
function before(date: Date, seconds: number | undefined, now: Date): Date | null {
  const time = seconds === undefined ? Number.NEGATIVE_INFINITY : date.getTime() - seconds * 1000
  return time > now.getTime() ? new Date(time) : null
}

/** What an open step's deadline still has to do. `told` is how often its people have heard that it's overdue. */
export function deadlineEvents(plan: LoadedRun["plan"], step: StepRow, now: Date, told = 0): Later[] {
  const { id: stepId, runId, dueAt } = step
  if (step.state !== "open" || dueAt === null) {
    return []
  }
  const { remindBefore, remindEvery } = definitionAt(plan, step).deadline ?? {}
  const event = (reminder: number, at: Date): Later => ({
    type: "step.due",
    data: { runId, stepId, dueAt: dueAt.toISOString(), reminder },
    at
  })
  if (told === 0) {
    const soon = before(dueAt, remindBefore, now)
    return [...(soon ? [event(0, soon)] : []), event(1, dueAt)]
  }
  if (remindEvery === undefined || told >= maxReminders) {
    return []
  }
  // After events were late, the next reminder still leaves people the time between two.
  const next = Math.max(dueAt.getTime() + told * remindEvery * 1000, now.getTime() + remindEvery * 1000)
  return [event(told + 1, new Date(next))]
}

/** What the end of an approval still has to do. */
export function lapseEvents({ id: runId, state, validUntil, definition }: RunRow, now: Date): Later[] {
  if (state !== "approved" || validUntil === null) {
    return []
  }
  const event = (isReminder: boolean, at: Date): Later => ({
    type: "run.lapse",
    data: { runId, validUntil: validUntil.toISOString(), isReminder },
    at
  })
  const soon = before(validUntil, definition.valid?.remindBefore, now)
  return [...(soon ? [event(true, soon)] : []), event(false, validUntil)]
}

/** Tells the admins about a run that still can't move on from a decided step in a while. */
export function lastCheck(step: StepRow): Later {
  return {
    type: "run.check",
    data: { runId: step.runId, stepId: step.id, isLast: true },
    at: new Date(Date.now() + checkForMs)
  }
}

/** Adds later events to a change. */
export function schedule(draft: Draft, events: readonly Later[]): void {
  for (const { type, data, at } of events) {
    planEvent(draft, type, data, at)
  }
}

/** Which reminders of an open step's deadline have gone out: 0 before it, and from 1 once it has passed. */
export async function findReminders(db: DatabaseAdapter, step: StepRow): Promise<readonly number[]> {
  const rows = await db.findMany<LogRow>({
    model: logModel,
    where: [
      { field: "runId", value: step.runId },
      { field: "stepId", value: step.id },
      { field: "type", operator: "in", value: ["step.dueSoon", "step.overdue"] }
    ]
  })
  const dueAt = step.dueAt?.toISOString()
  return rows.flatMap(({ details }) => (details.dueAt === dueAt ? (details.reminder ?? []) : []))
}

/** Every event a run should have waiting, from how it is now. */
async function waitingEvents({ db, now }: Engine, { run, plan, step }: LoadedRun): Promise<Later[]> {
  if (run.state !== "running" || !step) {
    return lapseEvents(run, now)
  }
  if (step.state !== "open") {
    return run.blocked ? [] : [lastCheck(step)]
  }
  return deadlineEvents(plan, step, now, Math.max(0, ...(await findReminders(db, step))))
}

/**
 * Changes a run for one of workflows' own events, once. Core writes the later events of a subscriber after its change, so
 * a crash between the two loses them. The event is then delivered again, finds its own history row, and schedules them.
 */
export async function changeOnce(engine: Engine, runId: string, work: (draft: Draft) => Promise<void>): Promise<void> {
  const run = await findRun(engine.db, runId)
  if (!run) {
    return
  }
  const made = await engine.db.findOne<LogRow>({
    model: logModel,
    where: [
      { field: "runId", value: runId },
      { field: "eventId", value: engine.eventId }
    ]
  })
  if (!made) {
    await updateRun(engine, runId, work)
    return
  }
  for (const { type, data, at } of await waitingEvents(engine, await loadAround(engine.db, run))) {
    engine.emit(type, data, { author: null, availableAt: at })
  }
}
