// What a kind of queue fills in, such as Cloudflare Queues, and what calls take and show of the kinds an app offers.
import type { SendResult } from "./options.js"

/** A customer's queue, and how to reach it. */
export type QueueTarget<Settings extends Record<string, string> = Record<string, string>> = {
  settings: Settings
  credentials: string | null
  /** Whose queue it is. It's `null` in an app without organizations, and for a queue that hears from all of them. */
  orgId: string | null
  destinationId: string
  /**
   * Makes a `POST` with the same checks as for an address: it goes to no private address, follows no redirect, and reads
   * the first 64 KB of the answer.
   */
  fetch: typeof fetch
  /** Ends when the time for the whole call is up. */
  signal: AbortSignal
}

/** One kind of queue that customers can choose. */
export type QueueAdapter<
  Input extends { type: string } = { type: string },
  Settings extends Record<string, string> = Record<string, string>,
  Setup extends Record<string, string | null> = Record<string, string | null>
> = {
  /** What a customer's `queue` has as its `type`, such as `cloudflareQueues`. */
  type: Input["type"]
  /** How much it takes. */
  limits: {
    /** The largest message, in bytes. */
    messageBytes: number
    /** The most messages in one call. */
    batchMessages: number
    /** The most bytes of all messages in one call. */
    batchBytes: number
    /** How many calls webhooks makes to one queue in a second, at most. */
    callsPerSecond: number
  }
  /**
   * Checks what the customer filled in, and splits it. `settings` is stored as it is and shown. `credentials` is stored
   * encrypted and never shown, or null when there are none. It throws a `BetterAppsError` with `INVALID_INPUT` when
   * something is wrong.
   */
  parse(input: Input): { settings: Settings; credentials: string | null }
  /**
   * What an organization needs to know to let the app in, such as the app's account at its cloud. `listQueueTypes` has it.
   * Leave it out when there's nothing to know.
   */
  getSetup?(owner: { orgId: string | null }): Setup
  /**
   * Tries what `parse` made of the input, before it's saved. It throws a `BetterAppsError` with `INVALID_INPUT` when it
   * doesn't work. Leave it out when only sending something can tell.
   */
  check?(queue: QueueTarget<Settings>): Promise<void>
  /**
   * Puts messages in the queue, and returns what came back for each, in the same order. Each `body` is JSON, without the
   * characters U+FFFE and U+FFFF, which not every service takes. It throws a `QueueSetupError` when the app itself can't
   * send.
   */
  send(messages: readonly { id: string; body: string }[], to: QueueTarget<Settings>): Promise<readonly SendResult[]>
}

/** The kinds of queue that an app offers. */
export type QueueAdapters = readonly QueueAdapter[]

/** What's shown of a queue: its kind, and everything that was filled in except the token. */
export type WebhookQueue = { type: string } & Record<string, string>

type InputOf<Adapter> = Adapter extends { type: infer Type; parse: (input: infer Input) => unknown }
  ? string extends Type
    ? { type: string } & Record<string, unknown>
    : Input
  : never

/** The same type with all its fields in one place, which is easier to read in an editor. */
type Flat<Type> = { [Key in keyof Type]: Type[Key] }

type ShownOf<Adapter> = Adapter extends { type: infer Type; parse: (input: never) => { settings: infer Settings } }
  ? Flat<{ type: Type } & Settings>
  : never

type OfferedOf<Adapter> = Adapter extends { type: infer Type; getSetup?: (owner: never) => infer Setup }
  ? string extends Type
    ? WebhookQueueType
    : Flat<{ type: Type } & (string extends keyof Setup ? unknown : Setup)>
  : never

/** A kind of queue that an app offers, with what an organization needs to know to let the app in. */
export type WebhookQueueType = { type: string } & Record<string, string | null>

/** The kinds of queue that the app offers. It's `never` in an app without queues. */
export type QueueTypeIn<Queues extends QueueAdapters> = OfferedOf<Queues[number]>

/** What a customer fills in for a queue, of any kind that the app offers. It's `never` in an app without queues. */
export type QueueInputIn<Queues extends QueueAdapters> = InputOf<Queues[number]>

/** What's shown of a queue, of any kind that the app offers. It's `never` in an app without queues. */
export type QueueIn<Queues extends QueueAdapters> = ShownOf<Queues[number]>
