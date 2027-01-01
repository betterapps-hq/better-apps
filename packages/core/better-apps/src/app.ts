import type { DatabaseAdapter } from "@better-apps/core"
import { hideQueryValues } from "@better-apps/core"
import type { ActionDefinition, CallInput, CallOutput } from "./action.js"
import { featureSegment } from "./address.js"
import { appId, type AppEmit, type AppEvent, type AppEventHandlers, type AppEvents } from "./app-events.js"
import { createDatabaseAdapter } from "./database.js"
import { managedApp, type ManagedApp, type ManagedFeature, type ManagedOptions } from "./deployment.js"
import { BetterAppsError } from "./errors.js"
import type { BetterAppsEvent, ReceivedEventData } from "./events.js"
import type { BetterAppsFeature } from "./feature.js"
import { answer, compileActions, readInput, type ActionTarget } from "./http.js"
import type { Actor, Author, Identity } from "./identity.js"
import type { BetterAppsOptions } from "./options.js"
import { createOutbox, type DeliverOptions, type DeliveryReport, type ErrorContext } from "./outbox.js"
import { compileEndpoints, matchEndpoint, overlap, type Endpoint, type RouteDefinition } from "./route.js"
import { startRun, type Run } from "./run.js"
import { createScheduledRun } from "./scheduled.js"
import type { StandardSchemaV1 } from "./standard-schema.js"
import { createSubjects, type SubjectDefinition, type Subjects } from "./subjects.js"
import { createRecorder, type Telemetry } from "./telemetry.js"
import { reportingWaitUntil, type WaitUntil } from "./wait-until.js"

/** Options for `createBetterApps`. */
export interface CreateBetterAppsOptions<
  Features extends readonly BetterAppsFeature[] = readonly BetterAppsFeature[],
  Events extends AppEvents = Record<never, never>
> extends BetterAppsOptions {
  features: Features
  /** Reads the signed-in user, such as `localIdentity()` or a provider's adapter. */
  identity: Identity
  /**
   * The kinds of records features attach things to, such as `invoice`, keyed by name, with who can see them. Features
   * that attach to records check these rules, so each subject type is declared once for all of them.
   */
  subjects?: Readonly<Record<string, SubjectDefinition>> | undefined
  /**
   * Events of the app's own code, keyed by type, such as `invoice.paid`. Declare each with `defineEvent`, and send it
   * with `app.emit`.
   */
  events?: Events | undefined
  /**
   * The app's handlers for events, keyed by the emitting feature's id, then the event type. Its own events are under
   * `app`. A handler that throws is tried again later.
   */
  on?: AppEventHandlers<Features, Events> | undefined
  /** The path `app.handler` is mounted on. The default is `/api/apps`. */
  basePath?: string | undefined
  /** The largest request body `app.handler` reads, in bytes. The default is 1 MiB. */
  maxBodySize?: number | undefined
  /**
   * Reports errors no caller sees: unexpected errors in actions called over HTTP and in routes, ones an action recovered
   * from, work handed to a context's `waitUntil`, subscribers that fail, and features' scheduled work. The default logs
   * them with `console.error`. If it throws or rejects, that's logged too, and delivery and the action's result go on as
   * if it hadn't. A promise it returns is handed to the request's, call's or delivery run's `waitUntil` when it has one,
   * so the report isn't cut off on Workers. Otherwise nothing waits for it.
   *
   * A failed query's error comes without the query's values, so what people saved doesn't end up in a log.
   */
  onError?: ((error: unknown, context: ErrorContext) => void | Promise<void>) | undefined
  /**
   * Where the app's monitoring gets how long calls, queries and events take, and which fail. Make it with
   * `openTelemetry` or `workersTracing`. Nothing is recorded without it, and what people write never is.
   */
  telemetry?: Telemetry | undefined
}

/** Options server code passes to `app.api` calls, which a browser can't send. */
export interface ApiCallOptions {
  /** The request the call serves. The identity adapter reads the actor from it. */
  request?: Request | undefined
  /**
   * The actor to act as, instead of reading one from `request`. `null` acts as a signed-out visitor. A call without
   * an actor or a request is trusted, so it skips access checks, and `undefined` is the same as leaving it out.
   */
  actor?: Actor | null | undefined
  /**
   * Attributes the call's writes to someone other than the actor, such as an email sender or a system job. It doesn't
   * change whose access is checked, or whether the call is trusted.
   */
  author?: Author | undefined
  /** The original time of an imported change. The default is now. */
  createdAt?: Date | undefined
  /** Marks the call's events silent, so notifications skip them. */
  silent?: boolean | undefined
  /**
   * Keeps event delivery, and work the action hands it, running after the call returns. Without it, the call waits for
   * delivery, and the action for its own work.
   */
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined
}

/** The platform hooks `app.handler` uses, such as a Cloudflare Worker's execution context. */
export interface HandlerContext {
  /**
   * Keeps event delivery, and work that routes and actions hand it, running after the response is sent. Without it, the
   * response waits for delivery and for a route's work, and an action waits for its own.
   */
  waitUntil?(promise: Promise<unknown>): void
}

/** An action as `app.api` exposes it. The input is optional when the action accepts `undefined`. */
export type ApiMethod<Input, Output> = undefined extends Input
  ? (input?: Input, options?: ApiCallOptions) => Promise<Output>
  : (input: Input, options?: ApiCallOptions) => Promise<Output>

/** One feature's actions in `app.api`. */
export type FeatureApi<Feature> = Feature extends { actions: infer Actions }
  ? { [Name in keyof Actions]: ApiMethod<CallInput<Actions[Name]>, CallOutput<Actions[Name]>> }
  : Record<never, never>

/** Every feature's actions, keyed by feature id, then action name. */
export type BetterAppsApi<Features extends readonly BetterAppsFeature[]> = {
  [Feature in Features[number] as Feature["id"]]: FeatureApi<Feature>
}

/** The events one feature declares, as subscribers receive them. */
export type FeatureEvent<Feature> = Feature extends { id: infer Id extends string; events: infer Events }
  ? {
      [Type in keyof Events & string]: BetterAppsEvent<ReceivedEventData<Events>[Type]> & {
        feature: Id
        type: Type
      }
    }[keyof Events & string]
  : never

/** Every event the app's features declare, as subscribers receive them. */
export type BetterAppsEvents<Features extends readonly BetterAppsFeature[]> = FeatureEvent<Features[number]>

/** A running app: its features' actions for server code and over HTTP, and its event outbox. */
export interface BetterApp<
  Features extends readonly BetterAppsFeature[] = readonly BetterAppsFeature[],
  // Whoever only needs the features, such as the hooks, takes an app with any events of its own.
  // oxlint-disable-next-line typescript/no-explicit-any
  Events extends AppEvents = any
> {
  /** Calls actions from server code, typed per feature, with options a browser can't send. */
  api: BetterAppsApi<Features>
  /**
   * Sends one of the app's own events, saved together with the app's own writes in `batch`, or in its transaction
   * `tx`. It returns `false` when the first write in `batch` changed no row, and then nothing was saved. An event that
   * nobody listens to, or wants, isn't saved, but what's in `batch` is.
   */
  emit: AppEmit<Events>
  /**
   * Answers the features' actions, at the method and path each feature's `http` gives them, and the features' routes,
   * such as `GET /s/:code`. Works on any runtime with the Fetch API, such as Cloudflare Workers and Node.
   */
  handler(request: Request, context?: HandlerContext): Promise<Response>
  /**
   * Delivers events left in the outbox by a crash or a failing subscriber, then has the features do their own scheduled
   * work, such as retries. Call it from a scheduled job. Its report counts the events of that work too.
   */
  deliverEvents(options?: DeliverOptions): Promise<DeliveryReport>
  /** The database adapter, for server code and tests. */
  db: DatabaseAdapter
  /** Who can see the app's subjects, so server code checks access the way features do. */
  subjects: Subjects
  options: CreateBetterAppsOptions<Features, Events>
  /** Types for the client and for subscribers. Use them with `typeof app.$Infer`; the values are empty. */
  $Infer: { Api: BetterAppsApi<Features>; Events: BetterAppsEvents<Features> | AppEvent<Events> }
}

interface RouteTarget {
  feature: BetterAppsFeature
  name: string
  route: RouteDefinition
}

interface Call {
  actor: Actor | null
  author: Author | null
  now: Date
  silent: boolean
  source: "http" | "api"
  request: Request | null
  trusted: boolean
}

// Feature ids and action names appear in URLs, so they're limited to characters that need no escaping.
const urlSafeName = /^[A-Za-z][\w-]*$/

async function validate(schema: StandardSchemaV1, value: unknown): Promise<unknown> {
  const result = await schema["~standard"].validate(value)
  if (result.issues) {
    throw new BetterAppsError("INVALID_INPUT", "The input isn't valid.", { issues: result.issues })
  }
  return result.value
}

/** Hands work to `waitUntil`, or waits for it without one, or when the runtime refuses it, such as after its context ended. */
async function handOff(work: Promise<void>, waitUntil: WaitUntil | undefined): Promise<void> {
  if (waitUntil) {
    try {
      waitUntil(work)
      return
    } catch {
      // Waited for below.
    }
  }
  await work
}

function errorResponse(error: BetterAppsError, headers: Record<string, string> = {}): Response {
  const body = { error: { code: error.code, message: error.message, ...(error.issues && { issues: error.issues }) } }
  const { retryAfter } = error
  const wait = retryAfter === undefined ? {} : { "retry-after": String(Math.max(1, Math.ceil(retryAfter))) }
  return Response.json(body, { status: error.status, headers: { ...wait, ...headers } })
}

function methodNotAllowed(allowed: readonly string[]): Response {
  const allow = allowed.join(", ")
  const error = new BetterAppsError("METHOD_NOT_ALLOWED", `This address takes ${allow} requests.`, { status: 405 })
  return errorResponse(error, { allow })
}

const internalError = () =>
  Response.json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong." } }, { status: 500 })

/** The subject types the app and its features declare, checked against the ones features use. */
function declareSubjects(options: CreateBetterAppsOptions): Map<string, SubjectDefinition> {
  const declared = new Map(Object.entries(options.subjects ?? {}))
  for (const feature of options.features) {
    for (const [subjectType, subject] of Object.entries(feature.subjects ?? {})) {
      if (declared.has(subjectType)) {
        throw new Error(
          `The "${feature.id}" feature declares the "${subjectType}" subject type, which is already declared.`
        )
      }
      declared.set(subjectType, subject)
    }
  }
  for (const feature of options.features) {
    for (const subjectType of feature.usesSubjects ?? []) {
      if (!declared.has(subjectType)) {
        throw new Error(
          `The "${feature.id}" feature uses the "${subjectType}" subject type, but nothing declares it. Add it to the app's subjects.`
        )
      }
    }
  }
  return declared
}

/** A provider resolves the managed features when the app first runs. */
export function createBetterApps<
  const Inputs extends readonly (BetterAppsFeature | ManagedFeature)[],
  const Events extends AppEvents = Record<never, never>
>(options: ManagedOptions<Inputs, Events>): ManagedApp<Inputs, Events>
/** Creates an app from a database adapter, an identity adapter and the features it enables. */
export function createBetterApps<
  const Features extends readonly BetterAppsFeature[],
  const Events extends AppEvents = Record<never, never>
>(options: CreateBetterAppsOptions<Features, Events>): BetterApp<Features, Events>
export function createBetterApps<Events extends AppEvents>(
  options:
    | CreateBetterAppsOptions<readonly BetterAppsFeature[], Events>
    | ManagedOptions<readonly (BetterAppsFeature | ManagedFeature)[], Events>
) {
  if ("provider" in options) {
    return managedApp(options, startApp, declareSubjects)
  }
  if (options.features.some((feature) => "definition" in feature && "bind" in feature)) {
    throw new Error("Supply a provider and app name or configure each feature's adapter explicitly.")
  }
  return startApp(options)
}

function startApp<Features extends readonly BetterAppsFeature[], Events extends AppEvents>(
  options: CreateBetterAppsOptions<Features, Events>
): BetterApp<Features, Events> {
  const { features } = options
  const basePath = `/${(options.basePath ?? "/api/apps").replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "")
  const maxBodySize = options.maxBodySize ?? 1024 * 1024
  const report =
    options.onError ??
    ((error: unknown, context: ErrorContext) => {
      const where = [context.feature, context.action ?? context.route ?? context.event?.type].filter(Boolean).join(" ")
      console.error(`Better Apps${where ? ` (${where})` : ""}:`, error)
    })
  // A reporter that fails, such as one using a context that has ended, mustn't stop delivery or replace a result.
  const reportFailed = (reportError: unknown) =>
    console.error("Better Apps: onError failed while reporting an error.", reportError)
  const onError = (error: unknown, context: ErrorContext, waitUntil?: WaitUntil) => {
    let reporting: Promise<void>
    try {
      hideQueryValues(error)
      reporting = Promise.resolve(report(error, context)).catch(reportFailed)
    } catch (reportError) {
      reportFailed(reportError)
      return
    }
    // A report still running after the response is sent would be cut off on Workers, so it's handed to waitUntil.
    try {
      waitUntil?.(reporting)
    } catch {
      // The runtime refused it, such as after its context ended, so the report runs on without it.
    }
  }
  const recorder = createRecorder(options.telemetry, (error) => onError(error, {}))
  const db = recorder.recordDatabase(createDatabaseAdapter(options))
  const identity = recorder.recordIdentity(options.identity)
  // The waitUntil each request was served or called with, so a grant's report from a check on it isn't cut off. Entries
  // go with their request, and a waitUntil the runtime refuses after the response is sent is ignored.
  const waitUntils = new WeakMap<Request, WaitUntil>()
  const subjects = createSubjects(declareSubjects(options), {
    db,
    identity,
    grants: features.flatMap((feature) => (feature.grants ? [{ feature: feature.id, grants: feature.grants }] : [])),
    reportError: (error, context, requests) =>
      onError(
        error,
        context,
        requests.map((request) => waitUntils.get(request)).find((waitUntil) => waitUntil !== undefined)
      )
  })
  // The app sends and hears events the way a feature does.
  const own: BetterAppsFeature = { id: appId, events: options.events, on: options.on as BetterAppsFeature["on"] }
  const outbox = createOutbox({ features: [...features, own], recorder, onError })
  const runScheduled = createScheduledRun({ features, outbox, recorder, onError })
  const start = (waitUntil: WaitUntil | undefined) => startRun({ db, identity, subjects }, waitUntil)

  for (const feature of features) {
    if (feature.id === appId) {
      throw new Error(`No feature can have the id "${appId}", since the app's own events are under it.`)
    }
    if (!urlSafeName.test(feature.id)) {
      throw new Error(`The feature id "${feature.id}" must start with a letter and use only letters, digits, _ and -.`)
    }
    for (const name of Object.keys(feature.actions ?? {})) {
      if (!urlSafeName.test(name)) {
        throw new Error(
          `The "${feature.id}" action "${name}" must start with a letter and use only letters, digits, _ and -.`
        )
      }
    }
  }
  // By each feature's part of its address.
  const actionEndpoints = new Map<string, { feature: BetterAppsFeature; endpoints: Endpoint<ActionTarget>[] }>()
  for (const feature of features) {
    const segment = featureSegment(feature.id)
    const taken = actionEndpoints.get(segment)
    if (taken) {
      throw new Error(`The "${taken.feature.id}" and "${feature.id}" features would both answer at /${segment}.`)
    }
    actionEndpoints.set(segment, { feature, endpoints: compileActions(feature) })
  }
  const routes = compileEndpoints(
    features.flatMap((feature) =>
      Object.entries(feature.routes ?? {}).map(([name, route]) => ({
        target: { feature, name, route },
        label: `"${feature.id}" route "${name}"`,
        method: route.method,
        path: route.path
      }))
    )
  )
  const base = basePath
    .split("/")
    .slice(1)
    .map((literal) => ({ literal }))
  for (const { target, method, segments } of routes) {
    for (const [literal, { feature, endpoints }] of actionEndpoints) {
      const hidden = endpoints.find(
        (action) => action.method === method && overlap(segments, [...base, { literal }, ...action.segments])
      )
      if (hidden) {
        throw new Error(
          `The "${target.feature.id}" route "${target.name}" could match the address of the "${feature.id}" action "${hidden.target.name}", which also takes ${method}.`
        )
      }
    }
  }

  /** Records a call from when it comes in until its answer is ready, which is what whoever made it waits for. */
  const recordCall = async <Output>(
    { feature, name }: Pick<ActionTarget, "feature" | "name">,
    source: Call["source"],
    answerIt: () => Promise<Output>
  ) =>
    recorder.recordRequest(
      {
        name: `${feature.id}.${name}`,
        attributes: { "better_apps.feature": feature.id, "better_apps.call": name, "better_apps.source": source },
        metric: "better_apps.call.duration"
      },
      answerIt
    )

  async function answerCall(
    { feature, action, name }: { feature: BetterAppsFeature; action: ActionDefinition; name: string },
    rawInput: unknown,
    call: Call,
    run: Run
  ) {
    const input = action.input ? await validate(action.input, rawInput) : rawInput
    const events = outbox.track(feature, call, run)
    const reportError = (error: unknown) => onError(error, { feature: feature.id, action: name }, run.waitUntil)
    try {
      const output = await action.handler({
        input,
        db: events.db,
        actor: call.actor,
        author: call.author,
        identity: run.identity,
        subjects: run.subjects,
        now: call.now,
        silent: call.silent,
        source: call.source,
        request: call.request,
        trusted: call.trusted,
        emit: events.emit,
        reportError,
        waitUntil: reportingWaitUntil(run.waitUntil, reportError),
        measure: recorder.measureFor(feature.id),
        eventTypes: outbox.eventTypes
      })
      await events.flush()
      return output
    } finally {
      // Events written before a failure belong to changes that committed, so they're delivered either way.
      await deliverWritten(events.written, feature, run)
    }
  }

  /** Delivers events a call wrote, in its `waitUntil` when it has one. */
  async function deliverWritten(written: readonly string[], feature: BetterAppsFeature, run: Run): Promise<void> {
    if (written.length === 0) {
      return
    }
    const delivery = outbox.deliver(written, run)
    if (run.waitUntil) {
      try {
        run.waitUntil(delivery)
        return
      } catch (error) {
        // The runtime refused it, such as after its context ended, so the call waits for delivery instead.
        onError(error, { feature: feature.id })
      }
    }
    await delivery
  }

  /** Who a call from server code is for: the actor it names, or the one its request is from. */
  async function findActor(
    { actor, request }: Pick<ApiCallOptions, "actor" | "request">,
    run: Run
  ): Promise<Actor | null> {
    if (actor !== undefined) {
      return actor
    }
    return request ? run.identity.getActor(request) : null
  }

  const emit: AppEmit<AppEvents> = async (type, data, emitOptions = {}) => {
    const { batch, tx, request, waitUntil, createdAt, silent, author, later, availableAt } = emitOptions
    // Types say these too, but a mistake here would lose an event or hang, so untyped callers hear about it as well.
    if (batch && tx) {
      throw new TypeError("Pass either `batch` or `tx` to `app.emit`, not both.")
    }
    if (batch?.length === 0) {
      throw new TypeError("`batch` needs at least one write. Leave it out to save only the event.")
    }
    if (tx && request) {
      throw new TypeError("`app.emit` can't read the actor inside a transaction. Read it before, and pass `actor`.")
    }
    const run = start(waitUntil)
    // Looking up who's signed in can take a query, so it's left out when nobody hears the event.
    const actor = outbox.isHeard({ feature: appId, type }) ? await findActor(emitOptions, run) : null
    const scope = {
      actor,
      author: actor ? ({ type: "user", userId: actor.userId } as const) : null,
      now: createdAt ?? new Date(),
      silent: silent ?? false
    }
    const events = outbox.track(own, scope, { db: tx ? db.withTransaction(tx) : run.db, waitUntil })
    events.emit(type, data, { author, later, availableAt })
    if (batch) {
      if (!(await events.db.batchWith({ queries: batch, operations: [] }))) {
        return false
      }
    } else {
      await events.flush()
    }
    // Only the app knows when its own transaction is done, so its events wait for the next `deliverEvents`.
    if (!tx) {
      await deliverWritten(events.written, own, run)
    }
    return true
  }

  const api: Record<string, Record<string, (input?: unknown, options?: ApiCallOptions) => Promise<unknown>>> = {}
  for (const feature of features) {
    const methods: (typeof api)[string] = {}
    for (const [name, action] of Object.entries(feature.actions ?? {})) {
      methods[name] = async (input, callOptions = {}) => {
        const { request, author, createdAt, silent, waitUntil } = callOptions
        if (request && waitUntil) {
          waitUntils.set(request, waitUntil)
        }
        return recordCall({ feature, name }, "api", async () => {
          const run = start(waitUntil)
          const actor = await findActor(callOptions, run)
          const call: Call = {
            actor,
            author: author ?? (actor ? { type: "user", userId: actor.userId } : null),
            now: createdAt ?? new Date(),
            silent: silent ?? false,
            source: "api",
            request: request ?? null,
            // `actor: null` names a signed-out visitor, so only a call that leaves the actor out can be trusted.
            trusted: callOptions.actor === undefined && !request
          }
          return answerCall({ feature, action, name }, input, call, run)
        })
      }
    }
    api[feature.id] = methods
  }

  async function serveRoute(
    { target }: Endpoint<RouteTarget>,
    params: Record<string, string>,
    request: Request,
    url: URL,
    waitUntil: WaitUntil | undefined
  ): Promise<Response> {
    const { feature, name } = target
    try {
      return await recorder.recordRequest(
        {
          name: `${feature.id}.${name}`,
          attributes: { "better_apps.feature": feature.id, "better_apps.route": name }
        },
        async () => runRoute(target, params, request, url, waitUntil)
      )
    } catch (error) {
      if (error instanceof BetterAppsError) {
        return errorResponse(error)
      }
      onError(error, { feature: feature.id, route: name }, waitUntil)
      return internalError()
    }
  }

  async function runRoute(
    { feature, name, route }: RouteTarget,
    params: Record<string, string>,
    request: Request,
    url: URL,
    waitUntil: WaitUntil | undefined
  ): Promise<Response> {
    const where = { feature: feature.id, route: name }
    const now = new Date()
    const run = start(waitUntil)
    const events = outbox.track(feature, { actor: null, author: null, now, silent: false }, run)
    // Work the handler keeps running after the response, settled before its events are written and delivered.
    const kept: Promise<unknown>[] = []
    const keep = (promise: Promise<unknown>) => {
      kept.push(
        promise.then(
          () => undefined,
          (error: unknown) => onError(error, where, waitUntil)
        )
      )
    }
    let answered = false
    let emitted = false
    const emit: typeof events.emit = (...args) => {
      events.emit(...args)
      emitted = true
    }
    // Settles the kept work, then writes the events left over, when the handler answered, and delivers them all.
    const settle = async () => {
      while (kept.length > 0) {
        await Promise.all(kept.splice(0))
      }
      try {
        if (answered) {
          await events.flush()
        }
      } catch (error) {
        onError(error, where, waitUntil)
      }
      if (events.written.length > 0) {
        await outbox.deliver(events.written, run)
      }
    }
    let actor: Promise<Actor | null> | undefined
    try {
      const response = await route.handler({
        request,
        url,
        params,
        db: events.db,
        identity: run.identity,
        subjects: run.subjects,
        now,
        getActor: async () => (actor ??= run.identity.getActor(request)),
        waitUntil: keep,
        measure: recorder.measureFor(feature.id),
        emit
      })
      answered = true
      if (request.method === "HEAD" && response.body) {
        // Cancelling the body lets the handler's source, such as a file being read from storage, close at once. It isn't
        // awaited: when the handler kept a clone, cancelling this branch settles only once the clone is read.
        void response.body.cancel().catch(() => undefined)
        return new Response(null, response)
      }
      return response
    } finally {
      // A route that kept no work and emitted nothing, such as a missing page, leaves nothing to settle.
      if (kept.length > 0 || emitted) {
        await handOff(settle(), waitUntil)
      }
    }
  }

  /** Answers with an action. `routeMethods` are those of the routes at the same address, which take other methods. */
  async function serveAction(
    request: Request,
    url: URL,
    routeMethods: readonly string[],
    waitUntil: WaitUntil | undefined
  ): Promise<Response> {
    const [segment = "", ...parts] = url.pathname.startsWith(`${basePath}/`)
      ? url.pathname.slice(basePath.length + 1).split("/")
      : []
    const match = matchEndpoint(actionEndpoints.get(segment)?.endpoints ?? [], request.method, parts)
    if (!match.found) {
      const allowed = [...new Set([...routeMethods, ...match.allowed])]
      return allowed.length > 0
        ? methodNotAllowed(allowed)
        : errorResponse(new BetterAppsError("NOT_FOUND", "There is no such action."))
    }
    const response = await answerAction(match.found, match.params, request, url, waitUntil)
    // What someone may see changes with who they are, so a cache between them and the app never keeps an answer.
    response.headers.set("cache-control", "private, no-store")
    return request.method === "HEAD" ? new Response(null, response) : response
  }

  async function answerAction(
    endpoint: Endpoint<ActionTarget>,
    params: Record<string, string>,
    request: Request,
    url: URL,
    waitUntil: WaitUntil | undefined
  ): Promise<Response> {
    const { target } = endpoint
    try {
      return await recordCall(target, "http", async () => {
        const input = await readInput(request, url, endpoint, params, maxBodySize)
        const run = start(waitUntil)
        const actor = await run.identity.getActor(request)
        const call: Call = {
          actor,
          author: actor ? { type: "user", userId: actor.userId } : null,
          now: new Date(),
          silent: false,
          source: "http",
          request,
          trusted: false
        }
        const output = await answerCall(target, input, call, run)
        return answer(output, target.http, `${basePath}/${featureSegment(target.feature.id)}`)
      })
    } catch (error) {
      if (error instanceof BetterAppsError) {
        return errorResponse(error)
      }
      onError(error, { feature: target.feature.id, action: target.name }, waitUntil)
      return internalError()
    }
  }

  async function handler(request: Request, context: HandlerContext = {}): Promise<Response> {
    if (context.waitUntil) {
      waitUntils.set(request, context.waitUntil.bind(context))
    }
    const waitUntil = context.waitUntil?.bind(context)
    const url = new URL(request.url)
    const match = matchEndpoint(routes, request.method, url.pathname.slice(1).split("/"))
    if (match.found) {
      return serveRoute(match.found, match.params, request, url, waitUntil)
    }
    return serveAction(request, url, match.allowed, waitUntil)
  }

  async function deliverEvents({ limit, scheduled, waitUntil }: DeliverOptions = {}): Promise<DeliveryReport> {
    const run = start(waitUntil)
    const pending = await outbox.deliverPending(run, { limit })
    if (scheduled === false) {
      return pending
    }
    const caused = await runScheduled(run)
    return { delivered: pending.delivered + caused.delivered, failed: pending.failed + caused.failed }
  }

  return {
    api: api as BetterAppsApi<Features>,
    emit: emit as AppEmit<Events>,
    handler,
    deliverEvents,
    db,
    subjects,
    options,
    $Infer: {} as BetterApp<Features, Events>["$Infer"]
  }
}
