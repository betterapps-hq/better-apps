// The feature's part of the scheduled job: later tries, giving up, deleting, storing secrets again, and handling what
// came in.
import type { ScheduledContext, Where } from "better-apps"
import { cleanUp, cleanUpReceived } from "./cleanUp"
import type { Config } from "./config"
import { each } from "./each"
import type { WebhooksEvents } from "./events"
import { createGate, createGateWithin, type Gate } from "./gate"
import { paceMs } from "./queue"
import { handleReceivedDue } from "./receivedJob"
import { deleteRemovedConnections } from "./removeConnection"
import type { Run } from "./run"
import { destinationModel, type DestinationRow } from "./schema"
import { sleep } from "./sleep"
import { storeSecretsAgain } from "./storeSecretsAgain"
import { after } from "./times"
import { takeTurn } from "./turn"
import { hasTime, is, isNotIn, isUntil } from "./where"

/** How many destinations a run reads at a time. */
const pageSize = 50

/**
 * Gives a turn to each destination whose time has come, the one that waits longest first, until none is left. It waits
 * for those whose time comes within `soonMs`.
 */
async function takeTurns(
  run: Run,
  which: Where,
  { width, gate, soonMs = 0 }: { width: number; gate: Gate; soonMs?: number }
): Promise<void> {
  const { db, reportError } = run.tools
  const broken: string[] = []
  while (run.canStart()) {
    const due = await db.findMany<DestinationRow>({
      model: destinationModel,
      where: [
        isUntil("nextSendTime", after(new Date(), soonMs)),
        which,
        ...(broken.length > 0 ? [isNotIn("id", broken)] : [])
      ],
      sortBy: { field: "nextSendTime", direction: "asc" },
      limit: pageSize
    })
    if (due.length === 0) {
      return
    }
    await each(due, width, async (destination) => {
      const waitMs = destination.nextSendTime!.getTime() - Date.now()
      if (waitMs > 0) {
        await sleep(waitMs)
      }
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
  { db, emit, measure, reportError, waitUntil, canStart }: ScheduledContext<WebhooksEvents>
): Promise<void> {
  let isStopped = false
  const run: Run = {
    config,
    tools: { db, emit, measure, reportError, waitUntil },
    canStart: () => !isStopped && canStart(),
    stop: () => {
      isStopped = true
    }
  }
  // A new event moves a queue's next call to at most this much later, and would otherwise end the turn of a run that
  // still has a lot to send to it.
  const soonMs = Math.max(0, ...[...config.queues.values()].map(paceMs))
  const size = config.maxConcurrentSends
  const half = Math.max(1, Math.floor(size / 2))
  const gate = createGate(size)
  /** One part that fails doesn't keep the others from their work. */
  const safely = async (work: Promise<void>) => work.catch(reportError)
  await Promise.all([
    safely(takeTurns(run, is("failingSince", null), { width: size, gate, soonMs })),
    // Those that are failing take at most half of the places, so the others always have room.
    safely(takeTurns(run, hasTime("failingSince"), { width: half, gate: createGateWithin(gate, half) })),
    safely(storeSecretsAgain(run)),
    safely(cleanUp(run)),
    safely(handleReceivedDue(run)),
    safely(cleanUpReceived(run)),
    safely(deleteRemovedConnections(run))
  ])
}
