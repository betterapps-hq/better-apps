import type { BetterAppsFeature } from "./feature.js"
import type { Identity } from "./identity.js"
import type { createOutbox, DeliveryReport, ErrorContext } from "./outbox.js"
import type { Subjects } from "./subjects.js"
import { takeTurns } from "./turns.js"
import { reportingWaitUntil, type WaitUntil } from "./wait-until.js"

/** How long features start new work in one run, so runs of a job that comes every minute don't pile up. */
const longestRunMs = 30_000

/**
 * Returns what does the features' own scheduled work, side by side, so a slow or failing one doesn't hold up the others.
 * It reports how the events of that work were delivered, and never throws.
 */
export function createScheduledRun(options: {
  features: readonly BetterAppsFeature[]
  outbox: Pick<ReturnType<typeof createOutbox>, "track" | "deliver">
  identity: Identity
  subjects: Subjects
  onError: (error: unknown, context: ErrorContext, waitUntil?: WaitUntil) => void
}): (waitUntil: WaitUntil | undefined) => Promise<DeliveryReport> {
  const { outbox, identity, subjects, onError } = options
  const working = options.features.flatMap((feature) =>
    feature.scheduled ? [{ feature, scheduled: feature.scheduled }] : []
  )

  return async (waitUntil) => {
    const report: DeliveryReport = { delivered: 0, failed: 0 }
    const until = new Date(Date.now() + longestRunMs)
    await Promise.all(
      working.map(async ({ feature, scheduled }) => {
        const reportError = (error: unknown) => onError(error, { feature: feature.id }, waitUntil)
        const letOthersIn = takeTurns()
        let hasMore = true
        // Handling a part's events takes time too, so this looks at the clock after that.
        while (hasMore && Date.now() < until.getTime()) {
          const events = outbox.track(
            feature,
            { actor: null, author: null, now: new Date(), silent: false },
            { waitUntil }
          )
          hasMore = false
          try {
            const part = await scheduled({
              db: events.db,
              identity,
              subjects,
              emit: events.emit,
              waitUntil: reportingWaitUntil(waitUntil, reportError),
              until,
              reportError
            })
            await events.flush()
            hasMore = part?.hasMore === true
          } catch (error) {
            reportError(error)
          }
          // A part's events are handled before the next one starts, so those of a long job never pile up in front of
          // others. Events written before a failure belong to changes that were saved, so they're delivered either way.
          const { delivered, failed } = await outbox.deliver(events.written, waitUntil)
          report.delivered += delivered
          report.failed += failed
          await letOthersIn()
        }
      })
    )
    return report
  }
}
