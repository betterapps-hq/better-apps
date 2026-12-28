import type { Actor } from "better-apps"
import { createKeyring, type Keyring } from "./encryption.js"
import { createFirstTries, type FirstTries } from "./firstTries.js"
import type { OutgoingEvent, SendWebhook, WebhooksOptions } from "./options.js"
import { findPlatform, type Platform } from "./platform.js"
import type { QueueAdapter, QueueAdapters } from "./queueAdapter.js"
import { holdMs as handlingHoldMs } from "./received.js"
import type { WebhookDestination } from "./records.js"
import { resolveSources, type Source } from "./resolveSources.js"
import type { DeliveryRow } from "./schema.js"
import { createCustomSend } from "./sendFromApp.js"
import { createNodeSend } from "./sendFromNode.js"
import { createWorkersSend } from "./sendFromWorkers.js"
import { dayMs, longestScheduleMs, secondMs } from "./times.js"

/** Thirty seconds, 5 minutes, 1, 3, 8, 24 and 36 hours, so 8 tries over 3 days. */
export const defaultRetryDelays: readonly number[] = [30, 300, 3600, 10_800, 28_800, 86_400, 129_600]

/** How long a server that took a delivery has for all but the request itself, before another can take it over. */
const spareMs = 45 * secondMs

/** How many things that came in are handled right away at the same time in one process, and how many of one customer. */
const handledAtOnce = 50
const handledOfOneCustomer = 10
/** The fewest days to keep what came in. It's handled for 3 days, and one that never was has to be found after that. */
const fewestDaysWithSources = 4

/** The options, checked once and with what an app left out, and what all calls in this process share. */
export type Config = {
  keyring: Keyring
  canManage: (args: { actor: Actor; orgId: string | null }) => boolean | Promise<boolean>
  isOffered: (event: { feature: string; type: string }) => boolean
  metadata: WebhooksOptions["metadata"]
  canReceive:
    | ((args: { destination: WebhookDestination; event: OutgoingEvent }) => boolean | Promise<boolean>)
    | undefined
  transform: WebhooksOptions["transform"]
  retryDelaysMs: readonly number[]
  /** Infinite when a destination is never paused. */
  pauseAfterMs: number
  timeoutMs: number
  /** How long whoever tries a delivery has it to themselves. */
  holdMs: number
  retentionMs: number
  maxPerOrg: number
  maxConcurrentSends: number
  allowLocal: boolean
  send: SendWebhook
  /** Which deliveries get their first try right away. */
  firstTries: FirstTries<Pick<DeliveryRow, "id" | "destinationId">>
  /** The kinds of queue that customers can choose, by their type. */
  queues: ReadonlyMap<string, QueueAdapter>

  /** The app's own sources, by name. */
  sources: ReadonlyMap<string, Source>
  canManageSources: (args: { actor: Actor }) => boolean | Promise<boolean>
  /** The feature's path under the app's origin, where its sources send to. */
  path: string
  /** Which of what comes in is handled right away. */
  firstHandling: FirstTries<{ id: string; customer: string | null }>
  /** How many each connection sent in this process since somebody last looked at its hour. */
  sentSinceLook: Map<string, number>
}

function wholeNumber(value: number | undefined, fallback: number, name: string, max = Number.MAX_SAFE_INTEGER): number {
  const number = value ?? fallback
  if (!Number.isInteger(number) || number < 1 || number > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? "of 1 or more" : `from 1 to ${max}`
    throw new Error(`The webhooks option \`${name}\` is a whole number ${range}.`)
  }
  return number
}

function readRetryDelays(delays: readonly number[]): number[] {
  if (!delays.every((seconds) => Number.isFinite(seconds) && seconds >= 0)) {
    throw new Error("The webhooks option `retryDelays` is a list of seconds, such as [30, 300, 3600].")
  }
  return delays.map((seconds) => seconds * secondMs)
}

function readPauseAfter(days: number | false): number {
  if (days === false) {
    return Infinity
  }
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error("The webhooks option `pauseAfterDays` is a number of days above 0, or `false` for never.")
  }
  return days * dayMs
}

/** What makes the requests: the app's own, or the one for this platform. */
function chooseSend(send: SendWebhook | undefined, platform: Platform | null, allowLocal: boolean): SendWebhook {
  if (send) {
    return createCustomSend(send)
  }
  switch (platform) {
    case "node":
      return createNodeSend({ allowLocal })
    case "workers":
      return createWorkersSend()
    case null:
      throw new Error(
        "Webhooks can only make its own requests on Node and Cloudflare Workers. Pass a `send` that refuses private addresses."
      )
  }
}

function readQueues(queues: QueueAdapters): Map<string, QueueAdapter> {
  const byType = new Map(queues.map((queue) => [queue.type, queue]))
  if (byType.size < queues.length) {
    throw new Error("The webhooks option `queues` has the same kind of queue twice.")
  }
  return byType
}

function readPath(path: string): string {
  const trimmed = `/${path.replace(/^\/+|\/+$/g, "")}`
  if (!/^(?:\/[\w\-.~!$&'()*+,;=@]+)+$/.test(trimmed)) {
    throw new Error(`The webhooks option \`path\` is a path such as "/api/apps/webhooks", and not "${path}".`)
  }
  return trimmed
}

export function resolveConfig(options: WebhooksOptions): Config {
  const allowLocal = options.allowLocalAddresses ?? false
  const platform = findPlatform()
  const timeoutMs = wholeNumber(options.timeoutSeconds, 15, "timeoutSeconds", 300) * secondMs
  const retryDelaysMs = readRetryDelays(options.retryDelays ?? defaultRetryDelays)
  const pauseAfterMs = readPauseAfter(options.pauseAfterDays ?? 3)
  const retentionMs = wholeNumber(options.retentionDays, 30, "retentionDays") * dayMs
  if (retentionMs < longestScheduleMs(retryDelaysMs) || (pauseAfterMs !== Infinity && retentionMs < pauseAfterMs)) {
    throw new Error(
      "The webhooks option `retentionDays` has to be longer than all of `retryDelays` together, each a tenth longer, and can't be shorter than `pauseAfterDays`. Otherwise events are deleted while they still wait."
    )
  }
  const sources = resolveSources(options.sources)
  if (sources.size > 0 && retentionMs < fewestDaysWithSources * dayMs) {
    throw new Error(
      `The webhooks option \`retentionDays\` is at least ${fewestDaysWithSources} with \`sources\`, since what comes in is tried for 3 days.`
    )
  }
  const holdMs = timeoutMs + spareMs
  const maxConcurrentSends = wholeNumber(
    options.maxConcurrentSends,
    platform === "workers" ? 6 : 50,
    "maxConcurrentSends"
  )
  return {
    keyring: createKeyring(options.encryptionKey),
    canManage: options.canManage ?? (({ actor }) => actor.roles.includes("owner") || actor.roles.includes("admin")),
    isOffered: ({ feature, type }) =>
      options.isOffered ? options.isOffered({ feature, type }) : type !== "link.clicked",
    metadata: options.metadata,
    canReceive: options.canReceive,
    transform: options.transform,
    retryDelaysMs,
    pauseAfterMs,
    timeoutMs,
    holdMs,
    retentionMs,
    maxPerOrg: wholeNumber(options.maxPerOrg, 10, "maxPerOrg"),
    maxConcurrentSends,
    allowLocal,
    send: chooseSend(options.send, platform, allowLocal),
    firstTries: createFirstTries({
      size: maxConcurrentSends,
      mostOfOne: Math.ceil(maxConcurrentSends / 2),
      holdMs,
      ownerOf: ({ destinationId }) => destinationId
    }),
    queues: readQueues(options.queues ?? []),
    sources,
    canManageSources: options.canManageSources ?? (() => false),
    path: readPath(options.path ?? "/api/apps/webhooks"),
    firstHandling: createFirstTries({
      size: handledAtOnce,
      mostOfOne: handledOfOneCustomer,
      holdMs: handlingHoldMs,
      // The app's own services can use all of it.
      ownerOf: ({ customer }) => customer
    }),
    sentSinceLook: new Map()
  }
}
