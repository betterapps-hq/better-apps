import type { BetterAppsFeature } from "./feature.js"
import type { createOutbox, DeliveryReport, ErrorContext } from "./outbox.js"
import type { Run } from "./run.js"
import type { Recorder } from "./telemetry.js"
import { takeTurns } from "./turns.js"
import { reportingWaitUntil, type WaitUntil } from "./wait-until.js"

/**
 * Returns what does the features' own scheduled work, side by side, so a slow or failing one doesn't hold up the others.
 * It reports how the events of that work were delivered, and never throws.
 */
export function createScheduledRun({
  features,
  outbox,
  recorder,
  onError
}: {
  features: readonly BetterAppsFeature[]
  outbox: Pick<ReturnType<typeof createOutbox>, "track" | "deliver">
  recorder: Recorder
  onError: (error: unknown, context: ErrorContext, waitUntil?: WaitUntil) => void
}): (run: Run) => Promise<DeliveryReport> {
  const working = features.flatMap((feature) => (feature.scheduled ? [{ feature, scheduled: feature.scheduled }] : []))

  return async (run) => {
    const { identity, subjects, waitUntil } = run
    const report: DeliveryReport = { delivered: 0, failed: 0 }
    const canStart = run.startWork()
    await Promise.all(
      working.map(async ({ feature, scheduled }) => {
        const reportError = (error: unknown) => onError(error, { feature: feature.id }, waitUntil)
        const letOthersIn = takeTurns()
        let hasMore: boolean
        // Everyone gets one part done, however many events went first. Handling those of a part counts too, so this
        // only asks after that.
        do {
          const events = outbox.track(feature, { actor: null, author: null, now: new Date(), silent: false }, run)
          hasMore = false
          try {
            hasMore = await recorder.record(
              { name: `${feature.id} scheduled`, attributes: { "better_apps.feature": feature.id } },
              async () => {
                const part = await scheduled({
                  db: events.db,
                  identity,
                  subjects,
                  emit: events.emit,
                  waitUntil: reportingWaitUntil(waitUntil, reportError),
                  canStart,
                  measure: recorder.measureFor(feature.id),
                  reportError
                })
                await events.flush()
                return part?.hasMore === true
              }
            )
          } catch (error) {
            reportError(error)
          }
          // A part's events are handled before the next one starts, so those of a long job never pile up in front of
          // others. Events written before a failure belong to changes that were saved, so they're delivered either way.
          const { delivered, failed } = await outbox.deliver(events.written, run)
          report.delivered += delivered
          report.failed += failed
          await letOthersIn()
        } while (hasMore && canStart())
      })
    )
    return report
  }
}
