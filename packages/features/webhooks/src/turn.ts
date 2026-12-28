// One destination's turn in a run of the scheduled job: what waits for it is sent, given up on or deleted.
import type { Where } from "better-apps"
import { takeAndTry, type Outcome } from "./attempt.js"
import type { Config } from "./config.js"
import type { HandlingTools, Tools } from "./context.js"
import { deletePart } from "./deletePart.js"
import type { Gate } from "./gate.js"
import { findNextTime, isDown, spacingMs, wake } from "./schedule.js"
import { deliveryModel, destinationModel, type DestinationRow } from "./schema.js"
import { after, latestOf, secondMs } from "./times.js"
import { hasTime, is, isIn, isUntil } from "./where.js"

/** A run of the scheduled job. */
export type Run = {
  config: Config
  tools: HandlingTools
  /** Whether there's time to start something new, and the platform allows more requests. */
  canStart: () => boolean
  /** Has the run send nothing more, once the platform allows no more requests. */
  stop: () => void
}

/** How long a turn starts new work, so one with much waiting doesn't keep the others from theirs. */
const longestTurnMs = 5 * secondMs
/** How many events a destination gets at the same time. */
const sentAtOnce = 3
/** How many deliveries are given up on in one write. */
const endedAtOnce = 500

/** When to look at a destination again: `null` when nothing waits, or `unknown` when somebody else has said so. */
type Next = Date | null | "unknown"

/** The destination as it is now, or `null` once it's paused, disabled or removed. */
async function findEnabled({ db }: Tools, { id }: DestinationRow): Promise<DestinationRow | null> {
  return db.findOne<DestinationRow>({
    model: destinationModel,
    where: [is("id", id), is("status", "enabled")]
  })
}

/** Sends what's due, a few at a time, until nothing is, nothing gets through or the time is up. */
async function sendWaiting({ config, tools, canStart, stop }: Run, seen: DestinationRow, gate: Gate): Promise<Next> {
  const { db } = tools
  const turnEnds = after(new Date(), longestTurnMs)
  let destination = seen
  while (canStart() && new Date() < turnEnds) {
    const wasDown = isDown(destination)
    let places = await gate.enter(wasDown ? 1 : sentAtOnce)
    let outcomes: Outcome[]
    try {
      // The run can be over by the time there's room, since the others can wait for slow receivers.
      if (!canStart()) {
        break
      }
      // Somebody can have paused it or changed its address meanwhile too.
      const [latest, due] = await Promise.all([
        findEnabled(tools, seen),
        db.findMany<{ id: string }>({
          model: deliveryModel,
          where: [is("destinationId", seen.id), isUntil("nextAttemptTime", new Date())],
          // While it's down, what became due last goes first, so one that's always refused doesn't hold up the others.
          sortBy: { field: "nextAttemptTime", direction: wasDown ? "desc" : "asc" },
          limit: places,
          select: ["id"]
        })
      ])
      if (!latest) {
        return "unknown"
      }
      // Most have one event waiting, so the other places are for the next destinations right away.
      gate.leave(places - due.length)
      places = due.length
      if (due.length === 0) {
        break
      }
      outcomes = await allOf(due.map(async ({ id }) => takeAndTry(config, tools, latest, id)))
    } finally {
      gate.leave(places)
    }
    if (outcomes.includes("unsent")) {
      stop()
      return new Date()
    }
    const current = await findEnabled(tools, seen)
    if (!current) {
      return "unknown"
    }
    destination = current
    // One that was missed is with another run, which says nothing about the destination.
    const isStuck = outcomes.includes("refused") || outcomes.includes("unreadable")
    if (isStuck && !outcomes.includes("accepted")) {
      return after(new Date(), spacingMs(destination))
    }
  }
  return findNextTime(db, seen.id)
}

/** Waits for all of them, also when one fails, so nothing goes on behind the back of whoever asked. */
async function allOf<Value>(work: readonly Promise<Value>[]): Promise<Value[]> {
  await Promise.allSettled(work)
  return Promise.all(work)
}

/** Gives up on what waits for a destination that was turned off. Nobody is told, since they know that it's off. */
async function giveUp({ tools: { db }, canStart }: Run, { id }: DestinationRow): Promise<Next> {
  // Somebody can turn it on again meanwhile, and what happens from then on has to be sent.
  const isStillOff: Where = { field: "destinationId", matches: [is("id", id), is("status", "disabled")] }
  while (canStart()) {
    const waiting = await db.findMany<{ id: string }>({
      model: deliveryModel,
      where: [is("destinationId", id), hasTime("nextAttemptTime"), isStillOff],
      limit: endedAtOnce,
      select: ["id"]
    })
    if (waiting.length > 0) {
      const ids = waiting.map((delivery) => delivery.id)
      await db.updateMany({
        model: deliveryModel,
        where: [isIn("id", ids), is("status", "pending"), isStillOff],
        update: { status: "failed", nextAttemptTime: null }
      })
    }
    if (waiting.length < endedAtOnce) {
      return null
    }
  }
  return new Date()
}

/** Deletes a removed destination's log, a part at a time. */
async function deleteLog({ tools: { db }, canStart }: Run, { id }: DestinationRow): Promise<Next> {
  const turnEnds = after(new Date(), longestTurnMs)
  while (canStart() && new Date() < turnEnds) {
    if (await deletePart(db, destinationModel, id)) {
      return "unknown"
    }
  }
  return new Date()
}

async function work(run: Run, seen: DestinationRow, gate: Gate): Promise<Next> {
  if (seen.removedAt) {
    return deleteLog(run, seen)
  }
  switch (seen.status) {
    case "enabled":
      return sendWaiting(run, seen, gate)
    case "disabled":
      return giveUp(run, seen)
    case "paused":
      return null
  }
}

/** Gives a destination its turn, unless another run has it. */
export async function takeTurn(run: Run, seen: DestinationRow, gate: Gate): Promise<void> {
  const { config, tools } = run
  const { db } = tools
  const claim = after(new Date(), Math.max(spacingMs(seen), config.holdMs))
  const isMine = await db.updateMany({
    model: destinationModel,
    where: [is("id", seen.id), is("nextSendTime", seen.nextSendTime)],
    update: { nextSendTime: claim }
  })
  if (isMine === 0) {
    return
  }
  const next = await work(run, seen, gate)
  if (next === "unknown") {
    return
  }
  // Never a time that has passed, so one with much waiting goes to the back of the line.
  const time = next && latestOf(next, new Date())
  const isSaved = await db.updateMany({
    model: destinationModel,
    where: [is("id", seen.id), is("nextSendTime", claim)],
    update: { nextSendTime: time }
  })
  if (isSaved === 0 || time !== null || seen.status === "paused") {
    return
  }
  // Now that it says nothing waits, whatever was saved just before is seen here, and what's saved later sees this.
  const missed = await findNextTime(db, seen.id)
  if (missed) {
    await db.batch([wake([seen.id], latestOf(missed, new Date()))])
  }
}
