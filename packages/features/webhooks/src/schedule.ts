// When a destination is looked at again. Its `nextSendTime` is never later than what's due for it, so a run finds the
// few destinations that have something to send without looking at any delivery.
import type { DatabaseAdapter, WriteOperation } from "better-apps"
import { deliveryModel, destinationModel, type DeliveryRow, type DestinationRow } from "./schema.js"
import { minuteMs } from "./times.js"
import { hasTime, is, isAfter, isEmptyOrAfter, isIn, isNot } from "./where.js"

/** How long a destination accepts nothing before new events wait instead of getting a try of their own. */
const downAfterMs = 5 * minuteMs
const longestSpacingMs = 10 * minuteMs

type Failing = Pick<DestinationRow, "failingSince">

const failingForMs = ({ failingSince }: Failing) => (failingSince ? Date.now() - failingSince.getTime() : 0)

/** Whether it has accepted nothing for so long that one event at a time finds out if it's back. */
export const isDown = (destination: Failing): boolean =>
  destination.failingSince !== null && failingForMs(destination) >= downAfterMs

/** The time between two tries of a destination that's failing: a minute at first, up to 10 after hours. */
export const spacingMs = (destination: Failing): number =>
  Math.min(Math.max(Math.ceil(failingForMs(destination) / 10 / minuteMs) * minuteMs, minuteMs), longestSpacingMs)

/**
 * Has a run look at destinations by some time. Whoever saves or moves a delivery does this after that's saved, so
 * whoever is done with a destination at that moment either sees the delivery, or is seen here. One that's paused is left
 * alone until it's turned on.
 */
export const wake = (destinationIds: readonly string[], time: Date): WriteOperation => ({
  type: "updateMany",
  model: destinationModel,
  where: [isIn("id", destinationIds), isNot("status", "paused"), isEmptyOrAfter("nextSendTime", time)],
  update: { nextSendTime: time }
})

/**
 * Plans the next call to a queue, unless one is planned before that. It changes a row when nobody else is about to make
 * one, so whoever planned this does. While the queue refuses calls, what's planned stays, however late that is.
 */
export const planCall = (destinationId: string, time: Date): WriteOperation => ({
  type: "updateMany",
  model: destinationModel,
  where: [
    is("id", destinationId),
    isNot("status", "paused"),
    { anyOf: [[is("nextSendTime", null)], [is("failingSince", null), isAfter("nextSendTime", time)]] }
  ],
  update: { nextSendTime: time }
})

/** When the first of what waits for a destination is due, or `null` when nothing waits. */
export async function findNextTime(db: DatabaseAdapter, destinationId: string): Promise<Date | null> {
  const [first] = await db.findMany<Pick<DeliveryRow, "nextAttemptTime">>({
    model: deliveryModel,
    where: [is("destinationId", destinationId), hasTime("nextAttemptTime")],
    sortBy: { field: "nextAttemptTime", direction: "asc" },
    limit: 1,
    select: ["nextAttemptTime"]
  })
  return first?.nextAttemptTime ?? null
}
