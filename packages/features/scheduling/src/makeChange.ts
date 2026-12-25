import type { Draft } from "./change.js"
import { newDraft, save } from "./change.js"
import { findIn, type Engine } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { logModel, type LogRow } from "./schema.js"
import { settleResources } from "./settleResources.js"
import { settleSeries } from "./settleSeries.js"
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

/** How long a change keeps trying when others get there first, in milliseconds. */
const patience = 10_000
const longestWait = 1000

/**
 * Works a change out and saves it. When another one got there first, it's worked out again from what's there now, after
 * a random wait, so many people who want the same thing don't all try again at once. It's as long as a few tries take,
 * which is longer when there are more of them, or when the database is slow.
 */
export async function makeChange<Result>(
  engine: Engine,
  work: (draft: Draft) => Promise<Result>,
  by?: Draft["by"]
): Promise<Result> {
  const started = performance.now()
  for (;;) {
    const began = performance.now()
    const draft = newDraft(engine, by)
    const result = await work(draft)
    await settleResources(draft)
    await settleSeries(draft)
    await passOn(draft)
    if (isEmpty(draft)) {
      return result
    }
    try {
      await save(draft)
    } catch (error) {
      if (!(await wasBeaten(draft))) {
        throw error
      }
      if (performance.now() - started > patience) {
        throw new SchedulingError("CONFLICT", "Too many people are changing this at once. Try again.", { cause: error })
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * Math.min(longestWait, (performance.now() - began) * 10))
      )
      continue
    }
    await finish(draft)
    return result
  }
}
