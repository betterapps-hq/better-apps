import {
  defineFeature,
  defineRoute,
  setupFeature,
  type StandardSchemaV1,
  type DeploymentProvider,
  type ManagedFeature,
  type BetterAppsFeature
} from "better-apps"
import type { WebhooksCalls } from "./calls.js"
import { resolveConfig, type Config } from "./config.js"
import { createConnection, getConnection, listConnections, updateConnection } from "./connectionCalls.js"
import {
  addConnectionSecret,
  getConnectionSecret,
  listConnectionSecrets,
  removeConnectionSecret
} from "./connectionSecrets.js"
import type { Context } from "./context.js"
import { createDestination } from "./createDestination.js"
import type { MaybeSchema } from "./data.js"
import type { SourceDefinitions } from "./defineSource.js"
import { forwardedEvents, webhooksEvents, type WebhooksEvents } from "./events.js"
import { getEventType, listEventTypes } from "./eventTypes.js"
import { handleEvent } from "./handleEvent.js"
import { webhooksHttp } from "./http.js"
import { inputs } from "./inputs.js"
import { runJob } from "./job.js"
import { getDestination, listDestinations } from "./listDestinations.js"
import { getAttempt, getDelivery, listAttempts, listDeliveries } from "./log.js"
import type { WebhooksOptions } from "./options.js"
import type { QueueAdapters } from "./queueAdapter.js"
import { getQueueType, listQueueTypes } from "./queueTypes.js"
import { receiveFromConnection, receiveFromSource } from "./receiveRequest.js"
import { removeConnection } from "./removeConnection.js"
import { removeDestination } from "./removeDestination.js"
import { removeOrganization, removeUser } from "./removeOwner.js"
import { removeSubject } from "./removeSubject.js"
import { toForwardedType } from "./resolveSources.js"
import { webhooksSchema } from "./schema.js"
import { getSecret, listSecrets, removeSecret, rotateSecret } from "./secrets.js"
import { resend, sendTest } from "./sendNow.js"
import {
  getReceivedEvent,
  getSource,
  listConnectionEvents,
  listSourceEvents,
  listSources,
  receive,
  updateReceivedEvent
} from "./sourceCalls.js"
import { listSubjectDeliveries } from "./subjectLog.js"
import { updateDestination } from "./updateDestination.js"
import { wantEvents } from "./wantEvents.js"

/** What an app's `transform` returns. It's open for code that doesn't know the app, which may have none. */
type TransformOf<Sent> = [Sent] extends [never]
  ? undefined
  : unknown extends Sent
    ? (() => Sent) | undefined
    : () => Sent

/** What other code can know of an app's sources: what each is, and by its type what it hands on. */
type KnownSources<Sources extends SourceDefinitions> = {
  readonly [Name in keyof Sources]: Pick<Sources[Name], "type" | "hasConnections" | "sent">
}

function createFeature<
  Schema extends MaybeSchema,
  Sent,
  Sources extends SourceDefinitions,
  Queues extends QueueAdapters
>(options: WebhooksOptions<Schema, Sent, Sources, Queues>) {
  type Calls = WebhooksCalls<Schema, Sources, Queues>
  // What the calls work with isn't typed by the app, and what it gives them is checked by its own schema.
  const config = resolveConfig(options as unknown as WebhooksOptions)
  const sources = [...config.sources.values()]
  const forwarded = sources.flatMap(({ name, forward, events }) =>
    forward ? (events ?? []).map((type) => toForwardedType(name, type)) : []
  )
  // The type leaves out what's handed on, since a handler in `on` never gets those: that's what `handle` is for.
  const events: WebhooksEvents<Schema, Queues> = {
    ...forwardedEvents(forwarded),
    ...webhooksEvents<Schema, Queues>()
  }
  const { defineAction } = setupFeature({ events })

  type Run<Name extends keyof Calls, Parsed> = (
    config: Config,
    context: Context,
    input: Parsed
  ) => Promise<WebhooksCalls[Name]["output"]>

  /** Declares a call whose callers pass what the app's schema takes, and get back what that makes of it. */
  const action = <Name extends keyof Calls, Parsed>(
    _name: Name,
    schema: StandardSchemaV1<unknown, Parsed>,
    run: Run<Name, Parsed>
  ) =>
    defineAction<StandardSchemaV1<Calls[Name]["input"], Parsed>, Calls[Name]["output"]>({
      input: schema as StandardSchemaV1<Calls[Name]["input"], Parsed>,
      handler: async (context) =>
        (await run(config, context as unknown as Context, context.input)) as Calls[Name]["output"]
    })
  /** Declares a call that only the app's own server can make. */
  const serverAction = <Name extends keyof Calls, Parsed>(
    _name: Name,
    schema: StandardSchemaV1<unknown, Parsed>,
    run: Run<Name, Parsed>
  ) =>
    defineAction<StandardSchemaV1<Calls[Name]["input"], Parsed>, Calls[Name]["output"], true>({
      input: schema as StandardSchemaV1<Calls[Name]["input"], Parsed>,
      serverOnly: true,
      handler: async (context) =>
        (await run(config, context as unknown as Context, context.input)) as Calls[Name]["output"]
    })

  return defineFeature({
    id: "webhooks",
    schema: webhooksSchema,
    http: webhooksHttp,
    events,
    // Only what gives the app its types, since other code can read this, and the key and what sources sign with are
    // secrets.
    options: {
      metadata: options.metadata,
      transform: options.transform,
      sources: Object.fromEntries(sources.map(({ name, type, hasConnections }) => [name, { type, hasConnections }]))
    } as unknown as { metadata: Schema; transform: TransformOf<Sent>; sources: KnownSources<Sources> },
    onAny: {
      wants: async (asked, context) => wantEvents(config, asked, context),
      handle: async (event, context) => handleEvent(config, event, context)
    },
    scheduled: async (context) => runJob(config, context),
    routes: {
      /**
       * Takes in what one of the app's own services sends, such as Stripe.
       *
       * The service signs it in its own way, so nobody has to be signed in. It's answered once it's saved, and the app
       * handles it after that. The same one is only saved once.
       * @throws MISSING_HEADERS It isn't signed.
       * @throws WRONG_SIGNATURE It isn't signed with the source's secret.
       * @throws TOO_OLD It was signed more than 5 minutes ago.
       * @throws INVALID_BODY The body isn't a JSON object, or has no id or type that fits.
       * @throws NOT_FOUND There's no such source, or it's one that customers connect.
       * @throws PAYLOAD_TOO_LARGE The body is larger than the source takes.
       */
      receiveEvent: defineRoute({
        path: `${config.path}/sources/:source/received-events`,
        method: "POST",
        docs: {
          params: { source: { description: "The source's name in the app's code, such as `stripe`." } },
          body: { type: "application/json", description: "What the service sends, byte for byte as it was signed." },
          answers: { 200: { description: "It's saved, it was here before, or the app doesn't want its type." } }
        },
        handler: async (context) => receiveFromSource(config, context)
      }),
      /**
       * Takes in what a customer's own system sends, such as their shop.
       *
       * The system signs it with the connection's secret, so nobody has to be signed in. It's answered once it's saved,
       * and the app handles it after that. The same one is only saved once.
       * @throws MISSING_HEADERS It isn't signed.
       * @throws WRONG_SIGNATURE It isn't signed with a secret of this connection.
       * @throws TOO_OLD It was signed more than 5 minutes ago.
       * @throws INVALID_BODY The body isn't a JSON object, or has no id or type that fits.
       * @throws NO_SECRET The connection has no secret yet.
       * @throws RATE_LIMITED The connection got more within an hour than it may. `Retry-After` says when to try again.
       * @throws NOT_FOUND There's no such connection.
       * @throws PAYLOAD_TOO_LARGE The body is larger than the source takes.
       */
      receiveConnectionEvent: defineRoute({
        path: `${config.path}/connections/:connectionId/received-events`,
        method: "POST",
        docs: {
          params: { connectionId: { description: "The connection's id, which is a part of its address." } },
          body: { type: "application/json", description: "What the system sends, byte for byte as it was signed." },
          answers: { 200: { description: "It's saved, it was here before, or the app doesn't want its type." } }
        },
        handler: async (context) => receiveFromConnection(config, context)
      })
    },
    actions: {
      /**
       * Lists the events that a destination can choose, each with whether there's an example of it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       */
      listEventTypes: action("listEventTypes", inputs.nothing, listEventTypes),
      /**
       * Reads an event that a destination can choose, with an example of the `data` that's sent.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       * @throws NOT_FOUND No destination can choose an event with this name.
       */
      getEventType: action("getEventType", inputs.eventType, getEventType),
      /**
       * Lists the kinds of queue that a destination can be, each with what the caller's organization needs to know to let
       * the app in, such as the app's account at that cloud.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       */
      listQueueTypes: action("listQueueTypes", inputs.listQueueTypes, listQueueTypes),
      /**
       * Reads one of the kinds of queue that a destination can be.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       * @throws NOT_FOUND The app doesn't offer this kind of queue.
       */
      getQueueType: action("getQueueType", inputs.queueType, getQueueType),
      /**
       * Lists the destinations of the caller's organization, the oldest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       */
      list: action("list", inputs.list, listDestinations),
      /**
       * Adds a destination, which gets events from then on: an address, or a queue of one of the kinds that the app
       * offers.
       *
       * The answer has an address's first secret, which is never shown again. A queue has none, and its token is in no
       * answer.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       * @throws LIMIT_EXCEEDED The organization has as many destinations as it can have.
       */
      create: action("create", inputs.create, createDestination),
      /**
       * Reads a destination.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      get: action("get", inputs.destination, getDestination),
      /**
       * Changes a destination, or turns it on or off. `events`, `metadata` and `queue` are replaced as a whole.
       *
       * Turning it on, or giving it a new address or queue, sends what waits right away, with all its tries ahead of it.
       * An address can't become a queue, or the other way round.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      update: action("update", inputs.update, updateDestination),
      /**
       * Removes a destination, with its secrets or its token, and its log. Nothing more is sent to it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      remove: action("remove", inputs.destination, removeDestination),
      /**
       * Lists the secrets that count for a destination, the newest first, without the secrets themselves.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       */
      listSecrets: action("listSecrets", inputs.destination, listSecrets),
      /**
       * Makes a new secret for a destination, which is never shown again. Requests are signed with the earlier ones too
       * until those run out.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       * @throws LIMIT_EXCEEDED The destination has five secrets that count, and `keepPreviousHours` isn't 0.
       * @throws CONFLICT The destination is a queue, which has no secrets.
       */
      rotateSecret: action("rotateSecret", inputs.rotateSecret, rotateSecret),
      /**
       * Reads until when a secret counts, without the secret itself.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The secret or its destination doesn't exist, or the caller can't manage it.
       */
      getSecret: action("getSecret", inputs.secret, getSecret),
      /**
       * Removes an earlier secret before it runs out, such as one that leaked.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The secret or its destination doesn't exist, or the caller can't manage it.
       * @throws CONFLICT It's the newest secret. `rotateSecret` replaces that one.
       */
      removeSecret: action("removeSecret", inputs.secret, removeSecret),
      /**
       * Lists what was sent to a destination and what still waits, the newest first unless it asks otherwise. With a
       * `subjectType` and `subjectId`, it's only what's about that record.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       */
      listDeliveries: action("listDeliveries", inputs.listDeliveries, listDeliveries),
      /**
       * Lists what was sent about a record and what still waits, to every destination of the organization. The newest come
       * first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       */
      listSubjectDeliveries: action("listSubjectDeliveries", inputs.listSubjectDeliveries, listSubjectDeliveries),
      /**
       * Sends a made-up event to a destination once, and waits for the answer.
       *
       * It works whatever the destination's status is. The answer is a 201 when the receiver refused it too, and
       * `attempt.status` says how it went.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       * @throws CONFLICT The destination's secret or token can't be read any more, or the app no longer offers its kind of queue.
       */
      sendTest: action("sendTest", inputs.sendTest, sendTest),
      /**
       * Reads a delivery, with the body that's sent.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage its destination.
       */
      getDelivery: action("getDelivery", inputs.delivery, getDelivery),
      /**
       * Lists the attempts of a delivery, the newest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The delivery doesn't exist, or the caller can't manage its destination.
       */
      listAttempts: action("listAttempts", inputs.listAttempts, listAttempts),
      /**
       * Sends a delivery once more now, and waits for the answer. It doesn't use up one of its tries.
       *
       * It works whatever the status of the delivery or its destination is. The answer is a 201 when the receiver
       * refused it too, and `attempt.status` says how it went.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The delivery doesn't exist, or the caller can't manage its destination.
       * @throws CONFLICT The destination's secret or token can't be read any more, or the app no longer offers its kind of queue.
       */
      resend: action("resend", inputs.delivery, resend),
      /**
       * Reads one attempt, with the start of what came back.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The attempt or its delivery doesn't exist, or the caller can't manage its destination.
       */
      getAttempt: action("getAttempt", inputs.attempt, getAttempt),
      /**
       * Lists what the app gets webhooks from. Someone who manages only their own organization's webhooks sees those that
       * they can connect.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can manage neither the app's sources nor their organization's webhooks.
       */
      listSources: action("listSources", inputs.nothing, listSources),
      /**
       * Reads one of the app's sources, with the address that its sender needs. One that customers connect has none itself.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can manage neither the app's sources nor their organization's webhooks.
       * @throws NOT_FOUND There's no such source, or it's the app's own and they can't manage those.
       */
      getSource: action("getSource", inputs.source, getSource),
      /**
       * Lists what came in from a source and all its connections, the newest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage the app's sources.
       * @throws NOT_FOUND There's no such source.
       */
      listSourceEvents: action("listSourceEvents", inputs.listSourceEvents, listSourceEvents),
      /**
       * Lists the systems that the caller's organization connected, the oldest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       */
      listConnections: action("listConnections", inputs.listConnections, listConnections),
      /**
       * Connects a system of the organization's own. The answer has the address that it sends to.
       *
       * `secret` in the answer is null while there's none, since the sender still has to show it. Otherwise it's never
       * shown again.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's webhooks.
       * @throws LIMIT_EXCEEDED The organization has as many connections as it can have.
       */
      createConnection: action("createConnection", inputs.createConnection, createConnection),
      /**
       * Reads a connection, with when something last came in and why something was last refused.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      getConnection: action("getConnection", inputs.connection, getConnection),
      /**
       * Changes the description of a connection. `null` removes it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      updateConnection: action("updateConnection", inputs.updateConnection, updateConnection),
      /**
       * Removes a connection, with its secrets and its log. Its address takes nothing more.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      removeConnection: action("removeConnection", inputs.connection, removeConnection),
      /**
       * Lists the secrets that count for a connection, the newest first, without the secrets themselves.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The connection doesn't exist, or the caller can't manage it.
       */
      listConnectionSecrets: action("listConnectionSecrets", inputs.connection, listConnectionSecrets),
      /**
       * Adds a secret to a connection, which is never shown again. The earlier ones count too until they run out.
       *
       * It's what the sender shows. For a sender that asks for a secret it can be left out, and then webhooks makes one.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The connection doesn't exist, its source is gone, or the caller can't manage it.
       * @throws LIMIT_EXCEEDED The connection has five secrets that count, and `keepPreviousHours` isn't 0.
       */
      addConnectionSecret: action("addConnectionSecret", inputs.addConnectionSecret, addConnectionSecret),
      /**
       * Reads until when a secret of a connection counts, without the secret itself.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The secret or its connection doesn't exist, or the caller can't manage it.
       */
      getConnectionSecret: action("getConnectionSecret", inputs.connectionSecret, getConnectionSecret),
      /**
       * Removes an earlier secret before it runs out, such as one that leaked.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The secret or its connection doesn't exist, or the caller can't manage it.
       * @throws CONFLICT It's the newest secret. `addConnectionSecret` replaces that one.
       */
      removeConnectionSecret: action("removeConnectionSecret", inputs.connectionSecret, removeConnectionSecret),
      /**
       * Lists what came in from a connection, the newest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The connection doesn't exist, or the caller can't manage it.
       */
      listConnectionEvents: action("listConnectionEvents", inputs.listConnectionEvents, listConnectionEvents),
      /**
       * Reads something that came in, with what was sent.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can manage neither the app's sources nor its connection.
       */
      getReceivedEvent: action("getReceivedEvent", inputs.receivedEvent, getReceivedEvent),
      /**
       * Handles something that came in once more now, and waits for how it goes.
       *
       * The answer is a 200 when the app's code fails again too, and `error` says why. It then has all its tries ahead of
       * it. One that's being handled at that moment stays as it is.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, its source is gone, or the caller can manage neither the app's sources nor its connection.
       */
      updateReceivedEvent: action("updateReceivedEvent", inputs.updateReceivedEvent, updateReceivedEvent),
      receive: serverAction("receive", inputs.receive, receive),
      removeSubject: serverAction("removeSubject", inputs.subject, removeSubject),
      removeOrganization: serverAction("removeOrganization", inputs.organization, removeOrganization),
      removeUser: serverAction("removeUser", inputs.user, removeUser)
    }
  })
}

/** The webhooks feature as `webhooks()` returns it. */
export type WebhooksFeature<
  Schema extends MaybeSchema = MaybeSchema,
  Sent = unknown,
  Sources extends SourceDefinitions = SourceDefinitions,
  Queues extends QueueAdapters = QueueAdapters
> = ReturnType<typeof createFeature<Schema, Sent, Sources, Queues>>

/**
 * Sends the app's events to addresses that its customers choose, signed as Standard Webhooks describes. It tries again
 * when a receiver is down, and keeps a log of what was sent. With `queues`, customers can choose a queue of their own
 * instead of an address.
 *
 * It also takes in what the app's own services send, such as Stripe, and what customers connect, such as their shop. It
 * checks who sent it, saves it, and runs the app's code until that works.
 */
export function webhooks<
  Schema extends MaybeSchema = undefined,
  Sent = never,
  Sources extends SourceDefinitions = Record<never, never>,
  Queues extends QueueAdapters = readonly []
>(
  options?: Omit<WebhooksOptions<Schema, Sent, Sources, Queues>, "encryptionKey"> & { encryptionKey?: never }
): ManagedFeature<WebhooksFeature<NoInfer<Schema>, NoInfer<Sent>, NoInfer<Sources>, NoInfer<Queues>>>
export function webhooks<
  Schema extends MaybeSchema = undefined,
  Sent = never,
  Sources extends SourceDefinitions = Record<never, never>,
  Queues extends QueueAdapters = readonly []
>(
  options: WebhooksOptions<Schema, Sent, Sources, Queues>
  // Without this, an app that gives no schema gets a guess from where the call stands.
): WebhooksFeature<NoInfer<Schema>, NoInfer<Sent>, NoInfer<Sources>, NoInfer<Queues>>
export function webhooks<
  Schema extends MaybeSchema = undefined,
  Sent = never,
  Sources extends SourceDefinitions = Record<never, never>,
  Queues extends QueueAdapters = readonly []
>(
  options:
    | WebhooksOptions<Schema, Sent, Sources, Queues>
    | (Omit<WebhooksOptions<Schema, Sent, Sources, Queues>, "encryptionKey"> & { encryptionKey?: never }) = {}
): BetterAppsFeature | ManagedFeature {
  if (options.encryptionKey !== undefined) {
    return createFeature<Schema, Sent, Sources, Queues>(options)
  }
  return {
    definition: { id: "webhooks", schema: webhooksSchema, requires: ["webhookKey"] },
    bind(provider: DeploymentProvider) {
      const encryptionKey = provider.binding("webhookKey")
      if (typeof encryptionKey !== "string") {
        throw new Error("Set the webhook encryption key before starting the app.")
      }
      return createFeature<Schema, Sent, Sources, Queues>({ ...options, encryptionKey })
    }
  } satisfies ManagedFeature
}
