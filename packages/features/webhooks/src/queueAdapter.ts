// What a kind of queue fills in, such as Cloudflare Queues, and what calls take and show of the kinds an app offers.
import type { SendResult } from "./options.js"

/** One kind of queue that customers can choose. */
export type QueueAdapter<
  Input extends { type: string } = { type: string },
  Settings extends Record<string, string> = Record<string, string>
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
  /** Puts messages in the queue, and returns what came back for each, in the same order. */
  send(
    messages: readonly { id: string; body: string }[],
    to: {
      settings: Settings
      credentials: string | null
      orgId: string | null
      destinationId: string
      /**
       * Makes a `POST` with the same checks as for an address: it goes to no private address, follows no redirect, and
       * reads the first 1 KB of the answer.
       */
      fetch: typeof fetch
      /** Ends when the time for the whole call is up. */
      signal: AbortSignal
    }
  ): Promise<readonly SendResult[]>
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

/** What a customer fills in for a queue, of any kind that the app offers. It's `never` in an app without queues. */
export type QueueInputIn<Queues extends QueueAdapters> = InputOf<Queues[number]>

/** What's shown of a queue, of any kind that the app offers. It's `never` in an app without queues. */
export type QueueIn<Queues extends QueueAdapters> = ShownOf<Queues[number]>
