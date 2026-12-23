// Tells a program that repeats what a check said, because it never heard back, from one whose answer is about new work.
import { getStep, isEnd, routesFor, type Plan, type Requirement } from "./flow.js"
import { askedAt, notRetracted, type Engine, type LoadedRun } from "./loadRun.js"
import type { CheckAnswer } from "./options.js"
import { logModel, responseModel, stepModel, type LogRow, type ResponseRow, type StepRow } from "./schema.js"

const asks = (requires: readonly Requirement[], check: string) =>
  requires.some((requirement) => "check" in requirement && requirement.check === check)

/** Whether a run went back from one step to the next it opened. Only an approval goes forward by way of a detour. */
function isBack({ order }: Plan, from: StepRow, to: StepRow): boolean {
  return order.includes(from.key) && order.includes(to.key)
    ? order.indexOf(to.key) <= order.indexOf(from.key)
    : from.state !== "approved"
}

/** The steps a run could still come to: those later in the list, and wherever approvals lead. */
function stepsAhead(plan: Plan, from: string): readonly string[] {
  const ahead = new Set([from])
  for (const key of ahead) {
    const later = plan.order.includes(key) ? plan.order.slice(plan.order.indexOf(key) + 1) : []
    const approved = routesFor(plan, getStep(plan, key), "approve").map(({ to }) => to)
    for (const next of [...later, ...approved]) {
      if (!isEnd(next)) {
        ahead.add(next)
      }
    }
  }
  return [...ahead].filter((key) => key !== from)
}

/**
 * Whether a check has said this already, and no step that asks it has opened since or is still ahead. Otherwise the same
 * words could be about that step, so they came too early or too late for it.
 */
export async function isRepeat(
  { db }: Pick<Engine, "db">,
  { run, plan }: Pick<LoadedRun, "run" | "plan">,
  { check, decision }: CheckAnswer
): Promise<boolean> {
  const where = [{ field: "runId", value: run.id }]
  const [answers, rows, steps] = await Promise.all([
    db.findMany<ResponseRow>({
      model: responseModel,
      where: [...where, { field: "check", value: check }, notRetracted]
    }),
    db.findMany<LogRow>({
      model: logModel,
      where: [...where, { field: "type", operator: "in", value: ["response.recorded", "run.updated"] }],
      sortBy: { field: "number", direction: "desc" }
    }),
    db.findMany<StepRow>({ model: stepModel, where, sortBy: { field: "number", direction: "asc" } })
  ])
  const byId = new Map(answers.map((answer) => [answer.id, answer]))
  const index = rows.findIndex(({ responseId }) => responseId !== null && byId.has(responseId))
  const last = byId.get(rows[index]?.responseId ?? "")
  const answered = steps.find(({ id }) => id === last?.stepId)
  if (!last || !answered || last.decision !== decision) {
    return false
  }
  const isChanged = rows
    .slice(0, index)
    .some(({ type, details }) => type === "run.updated" && details.changed?.some((part) => part !== "title"))
  const opened = steps.filter(({ number, state }) => number > answered.number && state !== "passedOver")
  if (isChanged || opened.some((step) => asks(askedAt(plan, step), check))) {
    return false
  }
  if (run.state !== "running") {
    return true
  }
  const [first, ...others] = opened.map((step, place) => isBack(plan, opened[place - 1] ?? answered, step))
  // The run is on its way back to the step because of this answer, which it has taken.
  if (first && answered.responseId === last.id && !others.includes(true)) {
    return true
  }
  return !stepsAhead(plan, (opened.at(-1) ?? answered).key).some((key) => asks(getStep(plan, key).requires, check))
}
