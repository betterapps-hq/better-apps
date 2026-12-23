import { planFlow, type Flow, type Outcome } from "../src/flow.js"
import { moveRun, startRun, type AskCondition } from "../src/moveRun.js"

/** Answers conditions from a table, and fails for one that isn't in it, as an app's own code might. */
export function answering(answers: Readonly<Record<string, boolean>>): AskCondition {
  return async (condition) => {
    const answer = answers[condition]
    if (answer === undefined) {
      throw new Error(`"${condition}" couldn't be read.`)
    }
    return answer
  }
}

/** Where a run goes as each step it opens ends one way after another, with passed over steps in brackets. */
export async function follow(
  flow: Flow,
  outcomes: readonly Outcome[],
  answers: Readonly<Record<string, boolean>> = {}
): Promise<string> {
  const plan = planFlow(flow)
  const ask = answering(answers)
  const left = [...outcomes]
  const path: string[] = []
  let move = await startRun(plan, ask)
  for (;;) {
    path.push(...move.passedOver.map((key) => `(${key})`))
    if (move.at !== "step") {
      return [...path, move.at === "end" ? move.state : "limit"].join(" > ")
    }
    const outcome = left.shift()
    if (!outcome) {
      return [...path, `${move.step}?`].join(" > ")
    }
    path.push(`${move.step} ${outcome}`)
    const next = await moveRun(plan, { step: move.step, outcome, progress: move.progress }, ask)
    if (!next) {
      return [...path, `${move.step} stays open`].join(" > ")
    }
    move = next
  }
}
