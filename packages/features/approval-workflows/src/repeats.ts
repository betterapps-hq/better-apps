// Tells a program that repeats what a check said, because it never heard back, from one whose answer is about new work.
import { isEnd, routesFor, type Plan, type Requirement } from "./flow.js"
import { askedAt, notRetracted, type Engine, type LoadedRun } from "./loadRun.js"
import type { CheckAnswer } from "./options.js"
import { logModel, responseModel, stepModel, type LogRow, type ResponseRow, type StepRow } from "./schema.js"

const asks = (requires: readonly Requirement[], check: string) =>
  requires.some((requirement) => "check" in requirement && requirement.check === check)

/**
 * Whether a run can come to a step that asks a check with nobody sending it back: because another step asks it too, or
 * because an approval after its own step leads back. A detour has no place in the list, so it's before every step.
 */
export function canAskAgain(plan: Plan, own: string, check: string): boolean {
  const { order, steps } = plan
  const place = order.indexOf(own)
  const leadsBack = (to: string) => !isEnd(to) && order.indexOf(to) <= place
  return [...steps.values()].some(
    (step) =>
      (step.key !== own && asks(step.requires, check)) ||
      (order.indexOf(step.key) >= place && routesFor(plan, step, "approve").some(({ to }) => leadsBack(to)))
  )
}

/** Whether any of these steps sent the run to a detour, or as far back as `own`. An approval never does. */
export function wasSentBack({ order }: Plan, own: string, path: readonly Pick<StepRow, "key" | "state">[]): boolean {
  const place = order.indexOf(own)
  return path.some(({ state }, index) => {
    const next = path[index + 1]
    const isRefusal = state !== "approved" && state !== "passedOver"
    return next !== undefined && isRefusal && (place === -1 || order.indexOf(next.key) <= place)
  })
}

/**
 * Whether a check has said this already, and the same words couldn't be about a step that asks it later. When they
 * could, they came too early or too late for that step.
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
  if (isChanged) {
    return false
  }
  const later = steps.filter(({ number }) => number > answered.number)
  if (later.some((step) => asks(askedAt(plan, step), check))) {
    return false
  }
  if (run.state !== "running") {
    return true
  }
  // This answer may have sent the run back itself, and then only what others did since matters.
  const path = answered.responseId === last.id ? later : [answered, ...later]
  return !canAskAgain(plan, answered.key, check) && !wasSentBack(plan, answered.key, path)
}
