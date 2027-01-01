// The browser half of Better Apps: a framework-free client that calls `app.handler`, typed from the server's features,
// and a small store framework layers bind to. It imports only types from the server code, so bundles stay small.
import type { CallInput, CallOutput } from "./action.js"
import { featureSegment, toHeaderJson } from "./address.js"
import type { BetterApp } from "./app.js"
import { BetterAppsClientError } from "./client-state.js"
import type { InputIssue } from "./errors.js"
import type { BetterAppsFeature } from "./feature.js"
import type { ActionHttp, FeatureHttp, QueryKind } from "./http.js"

export { BetterAppsClientError, createStore, type Store } from "./client-state.js"
export { parseQueryKey, queryKey } from "./query-key.js"
export {
  createQueryStore,
  refusalStatus,
  type QueryData,
  type QueryOptions,
  type QueryRead,
  type QueryState,
  type QueryStore
} from "./query-store.js"
export { largestPage, pageSize } from "./page-size.js"

/** Any value JSON can carry. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * A value as JSON carries it to the browser: dates become ISO strings, and a value typed `unknown`, such as a comment's
 * body, is whatever JSON can carry. A tuple, such as the start and end of a range, keeps its length.
 */
export type Serialized<Value> = unknown extends Value
  ? JsonValue
  : Value extends JsonValue
    ? Value
    : Value extends Date
      ? string
      : Value extends (...args: never[]) => unknown
        ? never
        : Value extends readonly unknown[]
          ? { -readonly [Index in keyof Value]: Serialized<Value[Index]> }
          : Value extends object
            ? { [Key in keyof Value]: Serialized<Value[Key]> }
            : Value

/** Options for one call. */
export interface CallOptions {
  /** Cancels the call. It then rejects with an `ABORTED` error, and if it hadn't been sent yet, it never is. */
  signal?: AbortSignal | undefined
}

/** An action as the client exposes it. The input is optional when the action accepts `undefined`. */
export type ClientMethod<Input, Output> = undefined extends Input
  ? (input?: Input, options?: CallOptions) => Promise<Serialized<Output>>
  : (input: Input, options?: CallOptions) => Promise<Serialized<Output>>

type IsServerOnly<Action> = Action extends { serverOnly?: infer Flag }
  ? [Exclude<Flag, undefined>] extends [never]
    ? false
    : [Exclude<Flag, undefined>] extends [true]
      ? true
      : false
  : false

/** One feature's actions that browsers can call. Server-only actions are left out. */
export type FeatureClient<Feature> = Feature extends { actions: infer Actions }
  ? {
      [Name in keyof Actions as IsServerOnly<Actions[Name]> extends true ? never : Name]: ClientMethod<
        CallInput<Actions[Name]>,
        CallOutput<Actions[Name]>
      >
    }
  : Record<never, never>

/** Every feature's browser actions, keyed by feature id, then action name. */
export type ClientApi<Features extends readonly BetterAppsFeature[]> = {
  [Feature in Features[number] as Feature["id"]]: FeatureClient<Feature>
}

// Taken from the Fetch API's own types, which Node and browsers share.
type HeadersInit = ConstructorParameters<typeof Headers>[0]

type FeaturesOf<App> = App extends BetterApp<infer Features> ? Features : readonly BetterAppsFeature[]

/** The `http` of each feature that has one, keyed by feature id. */
type HttpOf<Features extends readonly BetterAppsFeature[]> = {
  [Feature in Features[number] as Feature extends { http: FeatureHttp } ? Feature["id"] : never]: Feature extends {
    http: infer Http extends FeatureHttp
  }
    ? Http
    : never
}

/** The method and path of the app's calls. Required once a feature has an `http`, since the client only has its types. */
export type ClientHttp<App = BetterApp> = keyof HttpOf<FeaturesOf<App>> extends never
  ? { http?: Readonly<Record<string, FeatureHttp>> | undefined }
  : {
      /** Each feature's `http`, keyed by feature id, such as `{ scheduling: schedulingHttp }`. */
      http: HttpOf<FeaturesOf<App>>
    }

/** How the client reaches `app.handler`. */
export type ClientOptions<App = BetterApp> = ClientConnection & ClientHttp<App>

/** Where the client sends calls, and what it sends with them. */
export interface ClientConnection {
  /** The server's origin, such as `https://app.example.com`. The default is the page's own. */
  baseURL?: string | undefined
  /** Where `app.handler` is mounted. The default is `/api/apps`, like the server's. */
  basePath?: string | undefined
  /** A `fetch` to use instead of the global one, such as one that adds a token, or `app.handler` in tests. */
  fetch?: ((input: string, init: RequestInit) => Promise<Response>) | undefined
  /** Headers for every call, or a function that returns them, such as an auth token. */
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>) | undefined
  /** Whether calls send cookies. The default is `same-origin`. */
  credentials?: RequestInit["credentials"] | undefined
}

/** A client for an app's actions: `client.<feature>.<action>(input)`. Pass `typeof app` for its types. */
export type BetterAppsClient<App = BetterApp> = ClientApi<FeaturesOf<App>> & {
  /** Calls an action by name, for code that doesn't know the feature's types. */
  $call(feature: string, action: string, input?: unknown, options?: CallOptions): Promise<unknown>
}

// Names a proxy must not answer, so the client isn't mistaken for a promise or a React element.
const reserved = new Set(["then", "toJSON", "$$typeof", "constructor"])

// Settles as `value` does, or rejects as soon as `signal` aborts, so a cancelled call stops waiting on headers, a fetch
// or a body, even ones that ignore the signal.
function unlessAborted<Value>(value: Value | Promise<Value>, signal: AbortSignal | undefined): Promise<Value> {
  if (!signal) {
    return Promise.resolve(value)
  }
  return new Promise<Value>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    // Handled even after an abort, so a value that rejects late isn't left as an unhandled rejection.
    Promise.resolve(value)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop))
    if (signal.aborted) {
      stop()
    } else {
      signal.addEventListener("abort", stop, { once: true })
    }
  })
}

function readError(status: number, body: unknown): BetterAppsClientError {
  const error = (body as { error?: { code?: unknown; message?: unknown; issues?: unknown } } | null)?.error
  if (error && typeof error.code === "string") {
    const message = typeof error.message === "string" ? error.message : error.code
    const issues = Array.isArray(error.issues) ? (error.issues as InputIssue[]) : undefined
    return new BetterAppsClientError(error.code, message, { status, issues })
  }
  return new BetterAppsClientError("INTERNAL_ERROR", `The server answered ${status}.`, { status })
}

/** Refuses a call before it's sent, when an address can't carry its input. */
const refuse = (field: string, message: string) =>
  new BetterAppsClientError("INVALID_INPUT", message, { status: 0, issues: [{ message, path: [field] }] })

function toText(field: string, value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  throw refuse(field, `"${field}" can't be sent in an address: use text, a number, true or false, or a date.`)
}

/** A field of a query as the texts to send, one for each item of a list. */
function toTexts(field: string, value: unknown, kind: QueryKind | undefined): string[] {
  if (kind === "json") {
    return [JSON.stringify(value)]
  }
  if (kind === "list" && Array.isArray(value)) {
    // An empty list is sent as an empty value, so a filter that lets nothing through isn't taken for no filter.
    if (value.length === 1 && value[0] === "") {
      throw refuse(field, `"${field}" can't be a list with only empty text.`)
    }
    return value.length > 0 ? value.map((item: unknown) => toText(field, item)) : [""]
  }
  if (kind === "nullable") {
    if (value === "") {
      throw refuse(field, `"${field}" can't be empty text.`)
    }
    return [value === null ? "" : toText(field, value)]
  }
  return [toText(field, value)]
}

/** A call as it's sent: its method, its path below the feature's, and its input as headers and a body. */
interface Sent {
  method: string
  path: string
  headers: Record<string, string>
  body: string | null
}

function describeCall(input: unknown, http: ActionHttp): Sent {
  const fields = new Map(Object.entries(input ?? {}).filter(([, value]) => value !== undefined))
  const take = (field: string) => {
    const value: unknown = fields.get(field)
    fields.delete(field)
    return value
  }
  const path = (http.path === "/" ? "" : http.path).replace(/:([^/]+)/g, (_, field: string) => {
    const text = toText(field, take(field) ?? "")
    // The browser would read "." and ".." as steps to another address, and send the call there.
    if (["", ".", ".."].includes(text)) {
      throw refuse(field, `"${field}" can't be "${text}".`)
    }
    return encodeURIComponent(text)
  })
  const headers: Record<string, string> = {}
  for (const [field, header] of Object.entries(http.headers ?? {})) {
    const value = take(field)
    if (value !== undefined && typeof header !== "string") {
      headers[header.name] = toHeaderJson(value)
    } else if (value !== undefined && typeof header === "string") {
      const text = toText(field, value)
      // Spaces around a value are dropped on the way, so it would arrive as another one.
      if (!/^[\x20-\x7e]+$/.test(text) || text !== text.trim()) {
        throw refuse(field, `"${field}" has characters a header can't carry.`)
      }
      headers[header] = text
    }
  }
  if (http.method !== "GET" && http.method !== "DELETE") {
    const body = JSON.stringify(Object.fromEntries(fields))
    return { method: http.method, path, headers: { "content-type": "application/json", ...headers }, body }
  }
  const query = new URLSearchParams()
  for (const [field, value] of fields) {
    for (const text of toTexts(field, value, http.query?.[field])) {
      query.append(field, text)
    }
  }
  // Older browsers have no `query.size`, and would send the call without its query.
  const search = query.toString()
  return { method: http.method, path: search ? `${path}?${search}` : path, headers, body: null }
}

/** Where a call is. An app that doesn't check its types can leave a feature's addresses out, so this says so. */
function addressOf(http: ClientOptions["http"], feature: string, action: string): ActionHttp {
  const own = http && Object.hasOwn(http, feature) ? http[feature] : undefined
  if (!own) {
    throw new Error(
      `The client doesn't have the addresses of "${feature}". Pass them to createBetterAppsClient, such as { http: { ${feature}: ${feature}Http } }.`
    )
  }
  const found = Object.hasOwn(own, action) ? own[action] : undefined
  if (!found) {
    throw new Error(`"${feature}" has no "${action}" action that browsers can call.`)
  }
  return found
}

/**
 * Creates a client that calls the app's actions over HTTP. Outputs arrive as JSON, so dates are ISO strings; feature
 * clients turn the ones they know back into dates.
 */
export function createBetterAppsClient<App = BetterApp>(
  ...args: ClientHttp<App> extends { http: unknown } ? [options: ClientOptions<App>] : [options?: ClientOptions<App>]
): BetterAppsClient<App> {
  const options: ClientOptions = args[0] ?? {}
  const baseURL = (options.baseURL ?? "").replace(/\/+$/, "")
  const basePath = `/${(options.basePath ?? "/api/apps").replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "")
  const call = async (feature: string, action: string, input?: unknown, { signal }: CallOptions = {}) => {
    const sent = describeCall(input, addressOf(options.http, feature, action))
    const aborted = () =>
      new BetterAppsClientError("ABORTED", "The call was cancelled.", { status: 0, cause: signal?.reason })
    let headers: Headers
    try {
      headers = new Headers(
        typeof options.headers === "function" ? await unlessAborted(options.headers(), signal) : options.headers
      )
    } catch (error) {
      // Headers that fail once the call is cancelled, such as a token refresh cut short by a sign-out, are part of it.
      if (signal?.aborted) {
        throw aborted()
      }
      throw error
    }
    // Headers can take a while, such as while a token refreshes. A call cancelled meanwhile, such as by a sign-out, is
    // never sent, since its headers may now belong to someone else.
    if (signal?.aborted) {
      throw aborted()
    }
    for (const [name, value] of Object.entries(sent.headers)) {
      headers.set(name, value)
    }
    const url = `${baseURL}${basePath}/${encodeURIComponent(featureSegment(feature))}${sent.path}`
    const init: RequestInit = {
      method: sent.method,
      headers,
      body: sent.body,
      credentials: options.credentials ?? "same-origin",
      signal: signal ?? null
    }
    let response: Response
    let text: string
    try {
      response = await unlessAborted((options.fetch ?? globalThis.fetch)(url, init), signal)
      text = await unlessAborted(response.text(), signal)
    } catch (error) {
      if (signal?.aborted) {
        throw aborted()
      }
      throw new BetterAppsClientError("NETWORK_ERROR", "The server couldn't be reached.", { status: 0, cause: error })
    }
    // A cancelled call rejects even when its fetch ignores the signal and answers anyway.
    if (signal?.aborted) {
      throw aborted()
    }
    let body: unknown = null
    try {
      body = text === "" ? null : JSON.parse(text)
    } catch (error) {
      if (response.ok) {
        throw new BetterAppsClientError("INTERNAL_ERROR", "The server's answer isn't JSON.", {
          status: response.status,
          cause: error
        })
      }
    }
    if (!response.ok) {
      throw readError(response.status, body)
    }
    return body
  }
  const features = new Map<string, object>()
  const featureProxy = (feature: string) =>
    new Proxy(
      {},
      {
        get: (_, action) =>
          typeof action === "string" && !reserved.has(action)
            ? (input?: unknown, callOptions?: CallOptions) => call(feature, action, input, callOptions)
            : undefined
      }
    )
  return new Proxy({ $call: call } as object, {
    get: (target, key) => {
      if (key === "$call") {
        return call
      }
      if (typeof key !== "string" || reserved.has(key)) {
        return Reflect.get(target, key)
      }
      let feature = features.get(key)
      if (!feature) {
        feature = featureProxy(key)
        features.set(key, feature)
      }
      return feature
    }
  }) as BetterAppsClient<App>
}

/** Waits for a call that removes something. It's also done when the thing was gone already, such as in another tab. */
export async function untilRemoved(call: Promise<unknown>): Promise<void> {
  try {
    await call
  } catch (error) {
    if (!(error instanceof BetterAppsClientError && error.code === "NOT_FOUND")) {
      throw error
    }
  }
}

// Servers and proxies commonly take 8,000 characters for an address, which also holds the rest of the call.
const maxListLength = 6000

/** Splits a list that travels in an address, such as record ids, into ones of at most `max` items that each fit. */
export function splitForAddress(items: readonly string[], field: string, max: number): string[][] {
  const pages: string[][] = []
  let length = 0
  for (const item of items) {
    // Counted the way the query is written, which encodes more characters than `encodeURIComponent` does.
    const added = `&${new URLSearchParams([[field, item]])}`.length
    const page = pages.at(-1)
    if (!page || page.length >= max || length + added > maxListLength) {
      pages.push([item])
      length = added
    } else {
      page.push(item)
      length += added
    }
  }
  return pages
}

/** Groups same-tick loads by subject type. Each caller waits only for pages containing its own IDs. */
export function createSubjectLoader(
  max: number,
  read: (subjectType: string, subjectIds: readonly string[]) => Promise<void>
) {
  const queued = new Map<string, { ids: Set<string>; pages: Promise<Map<string, Promise<void>>> }>()

  async function dispatch(subjectType: string, ids: Set<string>) {
    await Promise.resolve()
    // A reset can be followed by a new batch of the same type before this microtask runs.
    if (queued.get(subjectType)?.ids !== ids) {
      throw new BetterAppsClientError("ABORTED", "The call was cancelled.", { status: 0 })
    }
    queued.delete(subjectType)
    // A reader can throw before returning a promise. Keep that failure on its own page too.
    const start = async (page: string[]) => read(subjectType, page)
    const pages = new Map<string, Promise<void>>()
    for (const page of splitForAddress([...ids], "subjectIds", max)) {
      const request = start(page)
      for (const id of page) {
        pages.set(id, request)
      }
    }
    return pages
  }

  return {
    async load(subjectType: string, subjectIds: readonly string[]): Promise<void> {
      if (!subjectIds.length) {
        return
      }
      let batch = queued.get(subjectType)
      if (!batch) {
        const ids = new Set<string>()
        batch = { ids, pages: dispatch(subjectType, ids) }
        queued.set(subjectType, batch)
      }
      const requested = [...subjectIds]
      for (const id of requested) {
        batch.ids.add(id)
      }
      const pages = await batch.pages
      await Promise.all(new Set(requested.map((id) => pages.get(id))))
    },
    /** Cancels unsent loads. The feature's client cancels requests already in flight. */
    reset() {
      queued.clear()
    }
  }
}
