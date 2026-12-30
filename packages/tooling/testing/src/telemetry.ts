import type { Telemetry, TelemetryAttributes } from "better-apps"

/** Telemetry to give a test app, and what it gets, in the order that the work started. */
export function recordTelemetry() {
  const spans: { name: string; attributes: TelemetryAttributes; isFailed: boolean }[] = []
  const telemetry: Telemetry = {
    startSpan: (name, attributes, work) => {
      const span = { name, attributes, isFailed: false }
      spans.push(span)
      return work({
        setAttributes: (more) => {
          span.attributes = { ...span.attributes, ...more }
        },
        setFailed: () => {
          span.isFailed = true
        },
        end: () => undefined
      })
    }
  }
  return { telemetry, spans }
}
