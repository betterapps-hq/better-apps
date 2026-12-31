import type { DatabaseAdapter } from "@better-apps/core"
import type { EmitOptions, EventData, NoEvents, OrgEventType } from "./events.js"
import type { Actor, Author, Identity } from "./identity.js"
import type { InferSchemaInput, InferSchemaOutput, StandardSchemaV1 } from "./standard-schema.js"
import type { Subjects } from "./subjects.js"
import type { Measure } from "./telemetry.js"

/** What an action handler receives. */
export interface ActionContext<Input, Events = NoEvents> {
  /** The input, after the action's schema has checked it. */
  input: Input
  /**
   * The app's database. A `batch` or `batchWith` also writes the events the action has emitted so far, so they commit
   * together.
   */
  db: DatabaseAdapter
  /** The user the call acts for, or `null` when nobody is signed in. */
  actor: Actor | null
  /**
   * Who the call's writes are attributed to: the actor, or an author server code names. `null` without either, so a
   * visitor a share let in counts as signed out until the action asks `subjects.getVisitor` who they are.
   */
  author: Author | null
  identity: Identity
  /** Who can see the app's subjects, for checking access to what the action attaches to. */
  subjects: Subjects
  /** When the call counts as happening: now, or the original time server code passes as `createdAt` for an import. */
  now: Date
  /** Whether server code asked for the call's events to be marked silent, so notifications skip them. */
  silent: boolean
  /** `http` for a request to `app.handler`, `api` for a call from server code through `app.api`. */
  source: "http" | "api"
  /** The request, for an HTTP call or an `app.api` call that passed one. */
  request: Request | null
  /**
   * Whether the app's own server code makes the call for nobody in particular, so it skips access checks: an `app.api`
   * call that passes neither an `actor` nor a `request`. An `author` doesn't change it, since it says who wrote
   * something, not who's asking. A call with `actor: null`, or a request nobody is signed in to, is a signed-out
   * visitor's, and is never trusted.
   */
  trusted: boolean
  /**
   * Emits one of the events the feature gives `setupFeature`. It's written to the outbox with the action's next `db.batch`, or after the
   * handler returns, and delivered to subscribers once written, or by the next `app.deliverEvents()` with `later`.
   * Events nobody subscribes to are dropped.
   */
  emit<const Type extends keyof Events & string>(type: Type, data: EventData<Events[Type]>, options?: EmitOptions): void
  /**
   * Reports an error the action recovered from, such as one of many items that failed, to the app's `onError`, named as
   * the action's. An error the handler throws is reported or thrown to its caller already. It never throws, and it
   * doesn't wait for the report.
   */
  reportError(error: unknown): void
  /**
   * Keeps work running after the call returns, such as a request to a slow server. A failure goes to the app's `onError`,
   * named as the action's. `undefined` when the platform, or the server code that makes the call, gave no `waitUntil`, so
   * wait for the work then.
   */
  waitUntil: ((promise: Promise<unknown>) => void) | undefined
  /**
   * Records a piece of the feature's own work in the app's telemetry, such as a request to another server, and returns what
   * the work does. `measure("send", work)` in webhooks is called `webhooks.send` there.
   */
  measure: Measure
  /** The types of event that say which organization they're about: each feature's, then the app's own under `app`. */
  eventTypes: readonly OrgEventType[]
}

/** A server function a feature exposes, with an optional Standard Schema for its input. */
export interface ActionDefinition<
  Schema extends StandardSchemaV1 | undefined = StandardSchemaV1 | undefined,
  Output = unknown,
  Events = NoEvents
> {
  /** Checks the input before the handler runs. Without one, the handler receives the input unchecked. */
  input?: Schema
  /** Only server code can call it, through `app.api`; `app.handler` answers as if it didn't exist. */
  serverOnly?: boolean | undefined
  handler(context: ActionContext<ActionInput<Schema>, Events>): Output | Promise<Output>
}

/** What a handler receives as input for a schema: the schema's output, or `unknown` without a schema. */
export type ActionInput<Schema> = [Schema] extends [StandardSchemaV1] ? InferSchemaOutput<Schema> : unknown

/** What a caller passes as input to an action. */
export type CallInput<Action> = Action extends { input?: infer Schema }
  ? [NonNullable<Schema>] extends [never]
    ? unknown
    : NonNullable<Schema> extends StandardSchemaV1
      ? InferSchemaInput<NonNullable<Schema>>
      : unknown
  : unknown

/** What an action returns to its caller. */
export type CallOutput<Action> = Action extends { handler: (...args: never[]) => infer Output }
  ? Awaited<Output>
  : never

/**
 * Declares an action and keeps its input and output types for `app.api` and the client. One that emits events is
 * declared with `setupFeature` instead.
 */
export function defineAction<
  Schema extends StandardSchemaV1 | undefined = undefined,
  Output = unknown,
  const ServerOnly extends boolean = false
>(
  action: ActionDefinition<Schema, Output> & { serverOnly?: ServerOnly | undefined }
): ActionDefinition<Schema, Output> & { serverOnly?: ServerOnly | undefined } {
  return action
}
