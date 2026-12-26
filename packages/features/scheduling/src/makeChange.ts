import type { Draft } from "./change.js"
import { newDraft, save } from "./change.js"
import { findIn, lookAgain, type Engine } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { numberKept } from "./numbers.js"
import { patience } from "./patience.js"
import { endInTheWay } from "./requests.js"
import { logModel, type LogRow } from "./schema.js"
import { settleResources } from "./settleResources.js"
import { settleSeries } from "./settleSeries.js"
import { newTurn, whatIsClaimed } from "./turns.js"
import { passOn } from "./waitlist.js"

async function finish({ engine, after }: Draft): Promise<void> {
  try {
    await Promise.all(after.map(async (run) => run()))
  } catch (error) {
    engine.reportError(error)
  }
}

const isEmpty = ({ created, updated, first, unlinked, forEveryone, messages }: Draft) =>
  created.size + updated.size + first.length + unlinked.length + forEveryone.length + messages.length === 0

/**
 * Whether another change took something this one wanted, or deleted something it points to. A change to many events
 * claims a number of each.
 */
async function wasBeaten({ engine: { db }, claims, needs }: Draft): Promise<boolean> {
  const logKeys = claims.flatMap(({ model, where: [key] }) =>
    model === logModel && key && "value" in key && typeof key.value === "string" ? [key.value] : []
  )
  const others = claims.filter(({ model }) => model !== logModel)
  const isThere = async ({ model, where }: Pick<Draft["claims"][number], "model" | "where">) =>
    (await db.findOne({ model, where, select: ["id"] })) !== null
  const [taken, found, kept] = await Promise.all([
    findIn<LogRow>(db, logModel, "logKey", logKeys, [], ["id"]),
    Promise.all(others.map(isThere)),
    Promise.all(needs.map(async ({ model, id }) => isThere({ model, where: [{ field: "id", value: id }] })))
  ])
  return taken.length > 0 || found.includes(true) || kept.includes(false)
}

/** After this many times that another server was first, the waits don't get longer. */
const mostLosses = 20

/**
 * Works a change out and saves it. When others want to change the same thing, it waits for its turn, and is worked out
 * again from what's there then. The same goes when another server got there first. That's after a random wait, of up to
 * as many tries as it lost, so servers don't keep trying at the same moment.
 */
export async function makeChange<Result>(
  engine: Engine,
  work: (draft: Draft) => Promise<Result>,
  by?: Draft["by"]
): Promise<Result> {
  const { draft, result } = await saveInTurn(engine, work, by)
  if (!isEmpty(draft)) {
    await finish(draft)
  }
  return result
}

async function saveInTurn<Result>(
  engine: Engine,
  work: (draft: Draft) => Promise<Result>,
  by?: Draft["by"]
): Promise<{ draft: Draft; result: Result }> {
  const deadline = performance.now() + patience
  const giveUpWhenLate = (cause?: unknown) => {
    if (performance.now() > deadline) {
      throw new SchedulingError("CONFLICT", "Too many people are changing this at once. Try again.", { cause })
    }
  }
  const turn = newTurn()
  let losses = 0
  let isSaved = false
  try {
    for (let isAgain = false; ; isAgain = true) {
      await turn.start(deadline)
      giveUpWhenLate()
      if (isAgain) {
        lookAgain(engine)
      }
      const began = performance.now()
      const draft = newDraft(engine, by)
      const result = await work(draft)
      await settleResources(draft)
      if (!(await endInTheWay(draft))) {
        continue
      }
      await settleSeries(draft)
      await passOn(draft)
      await numberKept(draft)
      if (isEmpty(draft)) {
        return { draft, result }
      }
      if (await turn.wait(whatIsClaimed(draft), deadline)) {
        continue
      }
      try {
        await save(draft)
        isSaved = true
        return { draft, result }
      } catch (error) {
        if (!(await wasBeaten(draft))) {
          throw error
        }
        giveUpWhenLate(error)
        losses = Math.min(losses + 1, mostLosses)
        const now = performance.now()
        const longest = Math.min((now - began) * losses, deadline - now)
        await new Promise((resolve) => setTimeout(resolve, Math.random() * longest))
      }
    }
  } finally {
    turn.leave({ isTurnedDown: !isSaved })
  }
}
