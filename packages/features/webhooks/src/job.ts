// The feature's part of the scheduled job: later tries, giving up, deleting, and storing secrets again.
import type { ScheduledContext, Where } from "better-apps"
import { cleanUp } from "./cleanUp.js"
import type { Config } from "./config.js"
import type { WebhooksEvents } from "./events.js"
import { createGate, createGateWithin, type Gate } from "./gate.js"
import { destinationModel, type DestinationRow } from "./schema.js"
import { storeSecretsAgain } from "./storeSecretsAgain.js"
import { takeTurn, type Run } from "./turn.js"
import { hasTime, is, isUntil } from "./where.js"

/** How many destinations a run reads at a time. */
const pageSize = 50

/** Runs jobs with at most `width` at once. */
async function each<Item>(items: readonly Item[], width: number, job: (item: Item) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        await job(item)
      }
    })
  )
}

/** Gives a turn to each destination whose time has come, the one that waits longest first, until none is left. */
async function takeTurns(run: Run, which: Where, { width, gate }: { width: number; gate: Gate }): Promise<void> {
  const { db, reportError } = run.tools
  const broken: string[] = []
  while (run.canStart()) {
    const due = await db.findMany<DestinationRow>({
      model: destinationModel,
      where: [
        isUntil("nextSendTime", new Date()),
        which,
        ...(broken.length > 0 ? [{ field: "id", operator: "not_in", value: broken } as const] : [])
      ],
      sortBy: { field: "nextSendTime", direction: "asc" },
      limit: pageSize
    })
    if (due.length === 0) {
      return
    }
    await each(due, width, async (destination) => {
      if (!run.canStart()) {
        return
      }
      try {
        await takeTurn(run, destination, gate)
      } catch (error) {
        // The others still get their turn. This one waits for the next run.
        broken.push(destination.id)
        reportError(error)
      }
    })
  }
}

export async function runJob(
  config: Config,
  { db, emit, reportError, until }: ScheduledContext<WebhooksEvents>
): Promise<void> {
  let isStopped = false
  const run: Run = {
    config,
    tools: { db, emit, reportError },
    canStart: () => !isStopped && new Date() < until,
    stop: () => {
      isStopped = true
    }
  }
  const size = config.maxConcurrentSends
  const half = Math.max(1, Math.floor(size / 2))
  const gate = createGate(size)
  /** One part that fails doesn't keep the others from their work. */
  const safely = async (work: Promise<void>) => work.catch(reportError)
  await Promise.all([
    safely(takeTurns(run, is("failingSince", null), { width: size, gate })),
    // Those that are failing take at most half of the places, so the others always have room.
    safely(takeTurns(run, hasTime("failingSince"), { width: half, gate: createGateWithin(gate, half) })),
    safely(storeSecretsAgain(config, db)),
    safely(cleanUp(config, db))
  ])
}
