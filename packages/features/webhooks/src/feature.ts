import { defineFeature, setupFeature, type StandardSchemaV1 } from "better-apps"
import type { WebhooksCalls } from "./calls.js"
import { resolveConfig, type Config } from "./config.js"
import type { Context } from "./context.js"
import { createDestination } from "./createDestination.js"
import type { MaybeSchema } from "./data.js"
import { webhooksEvents } from "./events.js"
import { getEventType, listEventTypes } from "./eventTypes.js"
import { createFirstTries } from "./firstTries.js"
import { handleEvent } from "./handleEvent.js"
import { webhooksHttp } from "./http.js"
import { inputs } from "./inputs.js"
import { runJob } from "./job.js"
import { getDestination, listDestinations } from "./listDestinations.js"
import { getAttempt, getDelivery, listAttempts, listDeliveries } from "./log.js"
import type { WebhooksOptions } from "./options.js"
import { removeDestination } from "./removeDestination.js"
import { removeOrganization, removeUser } from "./removeOwner.js"
import { webhooksSchema } from "./schema.js"
import { getSecret, listSecrets, removeSecret, rotateSecret } from "./secrets.js"
import { resend, sendTest } from "./sendNow.js"
import { updateDestination } from "./updateDestination.js"
import { wantEvents } from "./wantEvents.js"

/** What an app's `transform` returns. It's open for code that doesn't know the app, which may have none. */
type TransformOf<Sent> = [Sent] extends [never]
  ? undefined
  : unknown extends Sent
    ? (() => Sent) | undefined
    : () => Sent

function createFeature<Schema extends MaybeSchema, Sent>(options: WebhooksOptions<Schema, Sent>) {
  type Calls = WebhooksCalls<Schema>
  // What the calls work with isn't typed by the app, and what it gives them is checked by its own schema.
  const config = resolveConfig(options as unknown as WebhooksOptions)
  const events = webhooksEvents<Schema>()
  const { defineAction } = setupFeature({ events })
  const firstTries = createFirstTries({ size: config.maxConcurrentSends, holdMs: config.holdMs })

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
    // Only what gives the app its types, since other code can read this and the key is a secret.
    options: { metadata: options.metadata, transform: options.transform } as unknown as {
      metadata: Schema
      transform: TransformOf<Sent>
    },
    onAny: {
      wants: async (asked, context) => wantEvents(config, asked, context),
      handle: async (event, context) => handleEvent(config, firstTries, event, context)
    },
    scheduled: async (context) => runJob(config, context),
    actions: {
      /**
       * Lists the events that a destination can choose, each with whether there's an example of it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's destinations.
       */
      listEventTypes: action("listEventTypes", inputs.nothing, listEventTypes),
      /**
       * Reads an event that a destination can choose, with an example of the `data` that's sent.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's destinations.
       * @throws NOT_FOUND No destination can choose an event with this name.
       */
      getEventType: action("getEventType", inputs.eventType, getEventType),
      /**
       * Lists the destinations of the caller's organization, the oldest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's destinations.
       */
      list: action("list", inputs.list, listDestinations),
      /**
       * Adds a destination, which gets events from then on. The answer has its first secret, which is never shown again.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN They can't manage their organization's destinations.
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
       * Changes a destination, or turns it on or off. `events` and `metadata` are replaced as a whole.
       *
       * Turning it on, or giving it a new address, sends what waits right away, with all its tries ahead of it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND It doesn't exist, or the caller can't manage it.
       */
      update: action("update", inputs.update, updateDestination),
      /**
       * Removes a destination, with its secrets and its log. Nothing more is sent to it.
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
       * Lists what was sent to a destination and what still waits, the newest first unless it asks otherwise.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       */
      listDeliveries: action("listDeliveries", inputs.listDeliveries, listDeliveries),
      /**
       * Sends a made-up event to a destination once, and waits for the answer.
       *
       * It works whatever the destination's status is. The answer is a 201 when the receiver refused it too, and
       * `attempt.status` says how it went.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The destination doesn't exist, or the caller can't manage it.
       * @throws CONFLICT The destination's secret can't be read any more. `rotateSecret` with `keepPreviousHours: 0` helps.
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
       * @throws CONFLICT The destination's secret can't be read any more. `rotateSecret` with `keepPreviousHours: 0` helps.
       */
      resend: action("resend", inputs.delivery, resend),
      /**
       * Reads one attempt, with the start of what came back.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The attempt or its delivery doesn't exist, or the caller can't manage its destination.
       */
      getAttempt: action("getAttempt", inputs.attempt, getAttempt),
      removeOrganization: serverAction("removeOrganization", inputs.organization, removeOrganization),
      removeUser: serverAction("removeUser", inputs.user, removeUser)
    }
  })
}

/** The webhooks feature as `webhooks()` returns it. */
export type WebhooksFeature<Schema extends MaybeSchema = MaybeSchema, Sent = unknown> = ReturnType<
  typeof createFeature<Schema, Sent>
>

/**
 * Sends the app's events to addresses that its customers choose, signed as Standard Webhooks describes. It tries again
 * when a receiver is down, and keeps a log of what was sent.
 */
export function webhooks<Schema extends MaybeSchema = undefined, Sent = never>(
  options: WebhooksOptions<Schema, Sent>
  // Without this, an app that gives no schema gets a guess from where the call stands.
): WebhooksFeature<NoInfer<Schema>, NoInfer<Sent>> {
  return createFeature<Schema, Sent>(options)
}
