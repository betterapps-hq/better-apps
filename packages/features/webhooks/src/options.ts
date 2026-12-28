import type { Actor, BetterAppsEvent } from "better-apps"
import type { DataSchema, MaybeSchema, MetadataOf } from "./data.js"
import type { SourceDefinitions } from "./defineSource.js"
import type { QueueAdapters, QueueIn } from "./queueAdapter.js"
import type { WebhookDestination } from "./records.js"

/** An event, as `canReceive` and `transform` get it: without the fields that never leave the app. */
export type OutgoingEvent = BetterAppsEvent & { orgId: string | null }

/** What came back. `retryAfter` is in seconds. */
export type SendResult = { statusCode: number; body: string; retryAfter: number | null }

/** Makes one request, without following redirects or connecting to a private address. It throws without an answer. */
export type SendWebhook = (request: {
  url: string
  headers: Readonly<Record<string, string>>
  body: string
  timeoutMs: number
  /** How much of the answer is needed, in bytes. The rest doesn't have to be read. */
  maxAnswerBytes: number
}) => Promise<SendResult>

/** How webhooks is set up in an app. */
export type WebhooksOptions<
  Schema extends MaybeSchema = MaybeSchema,
  Sent = unknown,
  Sources extends SourceDefinitions = SourceDefinitions,
  Queues extends QueueAdapters = QueueAdapters
> = {
  /**
   * What secrets and tokens are encrypted with in the database: at least 32 characters that only the server knows. With a list, the
   * first encrypts, and all of them can read what they stored.
   */
  encryptionKey: string | readonly [string, ...string[]]

  /**
   * Who manages an organization's destinations and connections, and reads their logs. People with the role owner or admin,
   * by default.
   */
  canManage?: ((args: { actor: Actor; orgId: string | null }) => boolean | Promise<boolean>) | undefined
  /**
   * Which events a destination can choose. All that can leave the app except `link.clicked`, by default. `feature` is
   * `app` for the app's own.
   */
  isOffered?: ((args: { feature: string; type: string }) => boolean) | undefined
  /** What the app keeps with a destination, checked by its own schema. Nothing, by default. */
  metadata?: (Schema & DataSchema) | undefined
  /** Whether a destination gets an event that it chose. It does, by default. */
  canReceive?:
    | ((args: {
        destination: WebhookDestination<MetadataOf<Schema>, QueueIn<Queues>>
        event: OutgoingEvent
      }) => boolean | Promise<boolean>)
    | undefined
  /** What's sent as an event's `data`. The event's own data, by default. */
  transform?: ((args: { event: OutgoingEvent }) => Sent) | undefined
  /** The kinds of queue that customers can choose besides an address, such as `[cloudflareQueues()]`. None, by default. */
  queues?: Queues | undefined

  /** What webhooks come in from, by a name that's part of each one's address, such as `{ stripe: stripe({ … }) }`. */
  sources?: Sources | undefined
  /**
   * Who reads what came in from all sources and connections, and handles it again. Only the app's own server code, by
   * default.
   */
  canManageSources?: ((args: { actor: Actor }) => boolean | Promise<boolean>) | undefined
  /** Where the feature is under the app's origin, for the addresses of its sources. `/api/apps/webhooks`, by default. */
  path?: string | undefined

  /** The waits after each failed try, in seconds. Thirty seconds up to 36 hours, by default. */
  retryDelays?: readonly number[] | undefined
  /** How many days a destination can accept nothing before it's paused. 3 by default, and `false` for never. */
  pauseAfterDays?: number | false | undefined
  /** How long a receiver has to answer, in seconds, up to 300. 15, by default. */
  timeoutSeconds?: number | undefined
  /** How long an event and its log are kept, in days. 30, by default, and at least 4 with `sources`. */
  retentionDays?: number | undefined
  /**
   * The most destinations an organization can add, and the most connections. 10 of each, by default. An app where each
   * form or project has webhooks of its own sets more.
   */
  maxPerOrg?: number | undefined
  /** The most requests that are open at the same time, in a run and for first tries. 6 on Workers and 50 elsewhere. */
  maxConcurrentSends?: number | undefined

  /** Lets destinations be on this computer or its network. For development, never in production. */
  allowLocalAddresses?: boolean | undefined
  /** Makes the requests. It's needed on a platform that's neither Node nor Workers. */
  send?: SendWebhook | undefined
}
