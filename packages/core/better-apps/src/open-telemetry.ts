import type { DurationMetric, Telemetry, TelemetryAttributes } from "./telemetry.js"

/** The part of an OpenTelemetry span that's used here. */
export interface OpenTelemetrySpan {
  setAttributes(attributes: Record<string, string | number | boolean>): unknown
  setStatus(status: { code: number }): unknown
  end(): void
}

/** The part of `trace` from `@opentelemetry/api` that's used here. */
export interface OpenTelemetryTrace {
  getTracer(name: string): {
    startActiveSpan<Work extends (span: OpenTelemetrySpan) => unknown>(
      name: string,
      options: { attributes: Record<string, string | number | boolean> },
      work: Work
    ): ReturnType<Work>
  }
}

/** The part of a histogram that's used here. */
export interface OpenTelemetryHistogram {
  record(value: number, attributes: Record<string, string | number | boolean>): void
}

/** The part of `metrics` from `@opentelemetry/api` that's used here. */
export interface OpenTelemetryMetrics {
  getMeter(name: string): {
    createHistogram(
      name: string,
      options: { description: string; unit: string; advice: { explicitBucketBoundaries: number[] } }
    ): OpenTelemetryHistogram
  }
}

/** What the app's telemetry calls the library these come from. */
const library = "better-apps"

/** `SpanStatusCode.ERROR`. */
const errorStatus = 2

/** OpenTelemetry's own advice for how long requests take, in seconds. Without it, they'd be in steps for milliseconds. */
const durationSteps = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10]

const descriptions: Record<DurationMetric, string> = {
  "better_apps.call.duration": "How long calls to features take.",
  "better_apps.event.duration": "How long features take to handle an event."
}

/**
 * Records what Better Apps does with OpenTelemetry: a span for each call, query and event, and how long calls and events
 * take. Pass `trace` and `metrics` from `@opentelemetry/api`, or only one of them.
 *
 * Start the app's OpenTelemetry SDK before the first call, since metrics from before it aren't recorded.
 */
export function openTelemetry({
  trace,
  metrics
}: {
  trace?: OpenTelemetryTrace | undefined
  metrics?: OpenTelemetryMetrics | undefined
}): Telemetry {
  const histograms = new Map<DurationMetric, OpenTelemetryHistogram>()
  const histogramOf = (from: OpenTelemetryMetrics, metric: DurationMetric) => {
    const known = histograms.get(metric)
    if (known) {
      return known
    }
    // Made once it's needed, since one from before the SDK starts never records anything.
    const made = from.getMeter(library).createHistogram(metric, {
      description: descriptions[metric],
      unit: "s",
      advice: { explicitBucketBoundaries: durationSteps }
    })
    histograms.set(metric, made)
    return made
  }
  return {
    startSpan: (name, attributes, work) => {
      if (!trace) {
        return work({ setAttributes: () => undefined, setFailed: () => undefined, end: () => undefined })
      }
      return trace.getTracer(library).startActiveSpan(name, { attributes: { ...attributes } }, (span) =>
        work({
          setAttributes: (more: TelemetryAttributes) => void span.setAttributes({ ...more }),
          setFailed: () => void span.setStatus({ code: errorStatus }),
          end: () => span.end()
        })
      )
    },
    ...(metrics && {
      recordDuration: (metric, seconds, attributes) => histogramOf(metrics, metric).record(seconds, { ...attributes })
    })
  }
}
