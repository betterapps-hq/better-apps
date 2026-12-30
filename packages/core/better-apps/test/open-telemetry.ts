// What an app's own monitoring gets, through OpenTelemetry's real packages.
import { context, metrics, trace } from "@opentelemetry/api"
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks"
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
  type Histogram
} from "@opentelemetry/sdk-metrics"
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace"

const statuses = ["unset", "ok", "error"] as const

/** A span and the ones inside it. */
export interface SpanTree {
  name: string
  attributes: Record<string, unknown>
  status: (typeof statuses)[number]
  inside: SpanTree[]
}

/** Starts an SDK as an app does, and gives what it received. */
export function startOpenTelemetry() {
  const spans = new InMemorySpanExporter()
  const measured = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE)
  const reader = new PeriodicExportingMetricReader({ exporter: measured, exportIntervalMillis: 60 * 60_000 })
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: spans })] }))
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }))

  const treeOf = (parent: string | undefined): SpanTree[] =>
    spans
      .getFinishedSpans()
      .filter(({ parentSpanContext }) => parentSpanContext?.spanId === parent)
      .sort((a, b) => a.startTime[0] - b.startTime[0] || a.startTime[1] - b.startTime[1])
      .map((span) => ({
        name: span.name,
        attributes: span.attributes,
        status: statuses[span.status.code] ?? "unset",
        inside: treeOf(span.spanContext().spanId)
      }))

  return {
    /** The spans that are in no other one, with those inside them, by when they started. */
    spans: () => treeOf(undefined),
    /** Each metric's series: how many pieces of work, and what they have in common. */
    metrics: async () => {
      measured.reset()
      await reader.forceFlush()
      const all = measured.getMetrics().flatMap(({ scopeMetrics }) => scopeMetrics.flatMap((scope) => scope.metrics))
      return all.flatMap(({ descriptor, dataPoints }) =>
        dataPoints.map(({ attributes, value }) => ({
          name: descriptor.name,
          unit: descriptor.unit,
          attributes,
          histogram: value as Histogram
        }))
      )
    },
    /** All that was received, as it would be sent on. */
    everything: async () => {
      await reader.forceFlush()
      const sent = spans.getFinishedSpans().map(({ name, attributes, status, events, links }) => ({
        name,
        attributes,
        status,
        events,
        links
      }))
      return JSON.stringify([sent, measured.getMetrics().map(({ scopeMetrics }) => scopeMetrics)])
    },
    stop: async () => {
      await reader.shutdown()
      trace.disable()
      metrics.disable()
      context.disable()
    }
  }
}

/** The names of spans, indented by which they're in. */
export const outline = (spans: readonly SpanTree[], depth = 0): string[] =>
  spans.flatMap(({ name, inside }) => [`${"  ".repeat(depth)}${name}`, ...outline(inside, depth + 1)])
