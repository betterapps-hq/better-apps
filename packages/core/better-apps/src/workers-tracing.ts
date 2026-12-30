import type { Telemetry } from "./telemetry.js"

/** The part of a span of Cloudflare Workers that's used here. */
export interface WorkersSpan {
  setAttributes(attributes: Record<string, string | number | boolean>): unknown
  setStatus(status: { code: "error" }): unknown
  end(): void
}

/** The part of `tracing` from `cloudflare:workers` that's used here. */
export interface WorkersTracing {
  startActiveSpan<Result>(name: string, work: (span: WorkersSpan) => Result): Result
}

/**
 * Records what Better Apps does with the tracing that Cloudflare Workers has built in: a span for each call, query and
 * event. Pass `tracing` from `cloudflare:workers`. Turn on traces in the Worker's `observability` settings to see them.
 */
export function workersTracing(tracing: WorkersTracing): Telemetry {
  return {
    startSpan: (name, attributes, work) =>
      tracing.startActiveSpan(name, (span) => {
        span.setAttributes({ ...attributes })
        return work({
          setAttributes: (more) => void span.setAttributes({ ...more }),
          setFailed: () => void span.setStatus({ code: "error" }),
          end: () => span.end()
        })
      })
  }
}
