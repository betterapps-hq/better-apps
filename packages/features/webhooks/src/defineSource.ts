import type { DatabaseAdapter } from "better-apps"
import type { ReceivedEventWithPayload, SecretFrom } from "./records.js"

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

type SharedOptions<Payload> = {
  /** The types to take. Others are answered 200 and not kept. All of them, by default. */
  events?: readonly [string, ...string[]] | undefined
  /** What the app does with one. It's tried again when it throws. `signal` says when its 5 minutes are over. */
  handle?: ((args: About<Payload> & { signal: AbortSignal }) => unknown) | undefined
  /** Lets destinations choose these events, as `<source>.<type>`. It needs `events`. */
  forward?: boolean | undefined
  /** The most a request can hold, in bytes. 1 MB, by default. */
  maxBodySize?: number | undefined
}

/** What only a service of the app's own takes. */
type OwnOptions<Payload> = {
  /** What its requests are signed with. With a list, any of them counts. */
  secret: string | readonly [string, ...string[]]
  connections?: undefined
  /** Whose an event is, and so whose destinations can get it. `forward` needs it. */
  getOrgId?: ((args: About<Payload>) => string | null | Promise<string | null>) | undefined
  maxPerHour?: undefined
}

/** What only a kind of system that customers connect takes. */
type ConnectionOptions = {
  /** Lets organizations connect one of their own, each with a secret of its own. */
  connections: true
  /** The most that one connection can send in an hour. 10,000, by default. */
  maxPerHour?: number | undefined
  secret?: undefined
  getOrgId?: undefined
}

/** What every kind of source takes. `Payload` is what the sender sends. */
export type SourceOptions<Payload = unknown> = SharedOptions<Payload> & (OwnOptions<Payload> | ConnectionOptions)

/** Something from a source that destinations can choose. */
export type Forwarded = { type: string; payload: unknown }

/** What a kind of source says about the secrets that its senders use. */
type AboutSecrets = {
  /** Whether a sender of this kind can have made a secret, when those have a form of their own. */
  isSecret: (secret: string) => boolean
  /** Whether the sender shows a secret, or asks for one. */
  secretFrom: SecretFrom
}

/** One of an app's sources, for `sources`. */
export type SourceDefinition<
  Sent extends Forwarded = Forwarded,
  HasConnections extends boolean = boolean
> = AboutSecrets & {
  /** What kind it is, such as `stripe`. */
  type: string
  options: SourceOptions
  read: ReadSource
  /** Whether customers connect one of their own. */
  hasConnections: HasConnections
  /** What it hands on to destinations. It's only a type, and never there. */
  sent?: Sent | undefined
}

/** The sources of an app, by name. */
export type SourceDefinitions = Readonly<Record<string, SourceDefinition>>

/** Each type by its own name, for a source that hands them on. */
type SentBy<Types extends readonly string[], IsForwarded> = IsForwarded extends true
  ? { type: Types[number]; payload: unknown }
  : never

/** What every source takes, with its types known by name. */
type NamedOptions<Types, IsForwarded> = Omit<SharedOptions<unknown>, "events" | "forward"> & {
  events?: Types | undefined
  forward?: IsForwarded | undefined
}

/** A kind of source. */
export type DefinedSource = {
  /** Its types are known by name. The payload is `unknown`. */
  <const Types extends readonly [string, ...string[]] = never, IsForwarded extends boolean = false>(
    options: NamedOptions<Types, IsForwarded> & OwnOptions<unknown>
  ): SourceDefinition<SentBy<Types, IsForwarded>, false>
  <const Types extends readonly [string, ...string[]] = never, IsForwarded extends boolean = false>(
    options: NamedOptions<Types, IsForwarded> & ConnectionOptions
  ): SourceDefinition<SentBy<Types, IsForwarded>, true>
  /** The payload has the type of what the sender sends, such as `stripe<Stripe.Event>`. */
  <Payload>(
    options: SharedOptions<Payload> & OwnOptions<Payload> & { forward: true }
  ): SourceDefinition<{ type: string; payload: Payload }, false>
  <Payload>(options: SharedOptions<Payload> & OwnOptions<Payload>): SourceDefinition<never, false>
  <Payload>(
    options: SharedOptions<Payload> & ConnectionOptions & { forward: true }
  ): SourceDefinition<{ type: string; payload: Payload }, true>
  <Payload>(options: SharedOptions<Payload> & ConnectionOptions): SourceDefinition<never, true>
}

/**
 * Makes a kind of source from how it reads a request.
 *
 * `isSecret` says whether a sender of this kind can have made a secret, when those have a form of their own. An app with
 * a wrong one doesn't start, and nobody can paste one. `secretFrom: "app"` is for a sender that asks for a secret, so
 * webhooks makes one for each connection.
 */
export function defineSource(
  type: string,
  read: ReadSource,
  {
    isSecret = () => true,
    secretFrom = "sender"
  }: { [Name in keyof AboutSecrets]?: AboutSecrets[Name] | undefined } = {}
): DefinedSource {
  const define = (options: SourceOptions): SourceDefinition => {
    const definition = { type, options, read, isSecret, secretFrom, hasConnections: options.connections === true }
    if (definition.hasConnections) {
      return definition
    }
    // An environment variable that isn't there gets here as `undefined`, whatever its type says.
    const secrets: (string | undefined)[] = [options.secret].flat()
    if (secrets.length === 0 || !secrets.every(Boolean)) {
      throw new Error(`The ${type} source has an empty secret, so anybody could sign for it.`)
    }
    if (!secrets.every((secret) => isSecret(secret ?? ""))) {
      throw new Error(`The ${type} source has a secret that ${type} can't have made.`)
    }
    return definition
  }
  return define as DefinedSource
}
