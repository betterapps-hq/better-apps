import type { WebhookAttempt, WebhookDelivery } from "./records.js"
import { isAccepted } from "./request.js"
import { isDown } from "./schedule.js"
import type { AttemptRow, DeliveryRow, DestinationRow, EventRow } from "./schema.js"

/** What the last try of a delivery is read with. The answer can be long, and a list doesn't show it. */
export const lastAttemptFields = ["deliveryId", "startTime", "durationMs", "statusCode", "error"] as const

type Last = Pick<AttemptRow, (typeof lastAttemptFields)[number]>

const outcome = (attempt: Pick<AttemptRow, "statusCode">): WebhookAttempt["status"] =>
  isAccepted(attempt) ? "delivered" : "failed"

/** A delivery as a call gives it back. Nothing is planned while its destination is off, or is down and being waited for. */
export const toDelivery = (
  { id, destinationId, status, nextAttemptTime, createdAt }: DeliveryRow,
  about: { event: Pick<EventRow, "id" | "type" | "timestamp">; last: Last | null; destination: DestinationRow }
): WebhookDelivery => {
  const { event, last, destination } = about
  return {
    id,
    destinationId,
    event: { id: event.id, type: event.type, timestamp: event.timestamp },
    status,
    nextAttemptTime: destination.status === "enabled" && !isDown(destination) ? nextAttemptTime : null,
    lastAttempt: last && {
      status: outcome(last),
      startTime: last.startTime,
      durationMs: last.durationMs,
      statusCode: last.statusCode,
      error: last.error
    },
    createdAt
  }
}

/** An attempt as a call gives it back. */
export const toAttempt = (row: AttemptRow): WebhookAttempt => ({
  id: row.id,
  deliveryId: row.deliveryId,
  status: outcome(row),
  isManual: row.isManual,
  startTime: row.startTime,
  durationMs: row.durationMs,
  statusCode: row.statusCode,
  error: row.error,
  responseBody: row.responseBody
})
