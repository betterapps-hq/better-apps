import type { DatabaseAdapter } from "better-apps"
import type { ReceivedEventWithPayload } from "./records.js"

/** A request, as a kind of source reads it. */
export type SourceRequest = {
  url: string
  headers: Headers
  /** What was sent, byte for byte, since that's what a sender signs. */
  body: Uint8Array<ArrayBuffer>
  /** What it can be signed with. Any of them counts. */
  secrets: readonly string[]
  now: Date
}

/** What a kind of source finds in a request that it trusts. Webhooks checks that there's an id and a type. */
export type SourceMessage = {
  /** The sender's own id for it, which is the same when it's sent again. */
  id: unknown
  /** The sender's own name for what happened. */
  type: unknown
  /** What happened, as JSON. */
  payload: unknown
  /** Headers to keep for `handle`. The others aren't saved, since they can hold secrets. */
  headers?: Readonly<Record<string, string>> | undefined
}

/**
 * Checks who sent a request and reads what's in it. It throws a `SourceError` for one it doesn't take. A `Response` is
 * answered as it is, such as to a sender that first asks something.
 */
export type ReadSource = (request: SourceRequest) => SourceMessage | Response | Promise<SourceMessage | Response>

type About<Payload> = { event: ReceivedEventWithPayload<Payload>; db: DatabaseAdapter }

/** What every kind of source takes. `Payload` is what the sender sends. */
export type SourceOptions<Payload = unknown> = {
  /** What its requests are signed with. With a list, any of them counts. */
  secret: string | readonly [string, ...string[]]
  /** The types to take. Others are answered 200 and not kept. All of them, by default. */
  events?: readonly [string, ...string[]] | undefined
  /** What the app does with one. It's tried again when it throws. `signal` says when its 5 minutes are over. */
  handle?: ((args: About<Payload> & { signal: AbortSignal }) => unknown) | undefined
  /** Lets destinations choose these events, as `<source>.<type>`. It needs `events` and `getOrgId`. */
  forward?: boolean | undefined
  /** Whose an event is, and so whose destinations can get it. */
  getOrgId?: ((args: About<Payload>) => string | null | Promise<string | null>) | undefined
  /** The most a request can hold, in bytes. 1 MB, by default. */
  maxBodySize?: number | undefined
}

/** Something from a source that destinations can choose. */
export type Forwarded = { type: string; payload: unknown }

/** One of an app's sources, for `sources`. */
export type SourceDefinition<Sent extends Forwarded = Forwarded> = {
  /** What kind it is, such as `stripe`. */
  type: string
  options: SourceOptions
  read: ReadSource
  /** What it hands on to destinations. It's only a type, and never there. */
  sent?: Sent | undefined
}

/** The sources of an app, by name. */
export type SourceDefinitions = Readonly<Record<string, SourceDefinition>>

/** Each type by its own name, for a source that hands them on. */
type SentBy<Types extends readonly string[], IsForwarded> = IsForwarded extends true
  ? { type: Types[number]; payload: unknown }
  : never

/** A kind of source. */
export type DefinedSource = {
  /** Its types are known by name. The payload is `unknown`. */
  <const Types extends readonly [string, ...string[]] = never, IsForwarded extends boolean = false>(
    options: Omit<SourceOptions, "events" | "forward"> & {
      events?: Types | undefined
      forward?: IsForwarded | undefined
    }
  ): SourceDefinition<SentBy<Types, IsForwarded>>
  /** The payload has the type of what the sender sends, such as `stripe<Stripe.Event>`. */
  <Payload>(options: SourceOptions<Payload> & { forward: true }): SourceDefinition<{ type: string; payload: Payload }>
  <Payload>(options: SourceOptions<Payload>): SourceDefinition<never>
}

/**
 * Makes a kind of source from how it reads a request. `isSecret` says whether a sender of this kind can have made a
 * secret, when those have a form of their own, so an app with a wrong one doesn't start.
 */
export function defineSource(
  type: string,
  read: ReadSource,
  { isSecret = () => true }: { isSecret?: ((secret: string) => boolean) | undefined } = {}
): DefinedSource {
  const define = (options: SourceOptions): SourceDefinition => {
    // An environment variable that isn't there gets here as `undefined`, whatever its type says.
    const secrets: (string | undefined)[] = [options.secret].flat()
    if (secrets.length === 0 || !secrets.every(Boolean)) {
      throw new Error(`The ${type} source has an empty secret, so anybody could sign for it.`)
    }
    if (!secrets.every((secret) => isSecret(secret ?? ""))) {
      throw new Error(`The ${type} source has a secret that ${type} can't have made.`)
    }
    return { type, options, read }
  }
  return define as DefinedSource
}
