// How an action's call travels over HTTP: the address that answers it, where its input comes from, and how its output
// goes back.
import type { ActionDefinition } from "./action.js"
import { BetterAppsError } from "./errors.js"
import type { BetterAppsFeature } from "./feature.js"
import { compileEndpoints, type Endpoint, type RouteMethod } from "./route.js"

/**
 * What a field of a query carries when it isn't text. A `list` holds text, and is sent by repeating the field. One that's
 * `nullable` is text or `null`, which is sent as an empty value.
 */
export type QueryKind = "boolean" | "number" | "list" | "nullable" | "json"

/** The header a field of the input travels in: its name when the field is text, or its name and `json` when it isn't. */
export type HeaderField = string | { name: string; kind: "json" }

/** The method and path of one action's call. */
export interface ActionHttp {
  /**
   * `GET` for a call that only reads, since a browser sends one from any link without asking. `GET` and `DELETE` take
   * their input from the address, and the others from a JSON body.
   */
  method: RouteMethod
  /**
   * The path below the feature's address, such as `/events/:eventId`, or `/` for that address itself. A segment that
   * starts with `:` is a field of the input. The feature's address is `{basePath}/{feature}`, with its id in kebab-case.
   */
  path: string
  /**
   * The fields in a `GET` or `DELETE` call's query that aren't text, by name, such as `{ limit: "number" }`. An address
   * only carries text, so this says how to read them back. Dates are sent as ISO text.
   */
  query?: Readonly<Record<string, QueryKind>> | undefined
  /**
   * Fields of the input that travel in a header, as the header's name by field. Use it for secrets, such as
   * `{ key: "booking-key" }`, since an address ends up in logs and browser history. A field that isn't text travels as
   * JSON, such as `{ author: { name: "shown-author", kind: "json" } }`.
   */
  headers?: Readonly<Record<string, HeaderField>> | undefined
  /**
   * Where to read what a call made, filled in from its output, such as `/bookings/:booking.id`. The call then answers
   * 201 with that address in `Location`, or 200 when the output doesn't name it. A `GET` action has to answer there.
   */
  created?: string | undefined
}

/** The method and path of a feature's calls, keyed by action name. The server and the browser's client share it. */
export type FeatureHttp = Readonly<Record<string, ActionHttp>>

/** An action browsers can call, and how. */
export interface ActionTarget {
  feature: BetterAppsFeature
  name: string
  action: ActionDefinition
  http: ActionHttp
}

/** Whether a call's input comes from its address rather than a body. */
const readsAddress = (method: RouteMethod) => method === "GET" || method === "DELETE"

/** A path with every parameter alike, so two paths that answer the same addresses are equal. */
const outline = (path: string) => path.replace(/:[^/]+/g, ":")

/** The addresses a feature's actions answer, below the feature's own. Throws for ones that can't work. */
export function compileActions(feature: BetterAppsFeature): Endpoint<ActionTarget>[] {
  const http = new Map(Object.entries(feature.http ?? {}))
  const actions = Object.entries(feature.actions ?? {}).filter(([, action]) => !action.serverOnly)
  for (const [name, { method, path, query, headers, created }] of http) {
    const where = `The "${feature.id}" feature's http for "${name}"`
    if (!actions.some(([action]) => action === name)) {
      throw new Error(`${where} names an action browsers can't call.`)
    }
    if (query && !readsAddress(method)) {
      throw new Error(`${where} lists a query, but a ${method} call takes its input from a JSON body.`)
    }
    const placed = path.split("/").flatMap((part) => (part.startsWith(":") ? [part.slice(1)] : []))
    for (const field of [...Object.keys(headers ?? {}), ...Object.keys(query ?? {})]) {
      if (placed.includes(field)) {
        throw new Error(`${where} takes "${field}" from two places. Use the path, a header or the query.`)
      }
      placed.push(field)
    }
    if (
      created &&
      ![...http.values()].some((other) => other.method === "GET" && outline(other.path) === outline(created))
    ) {
      throw new Error(`${where} creates something at "${created}", where no GET action answers.`)
    }
  }
  return compileEndpoints(
    actions.map(([name, action]) => {
      const own = http.get(name)
      if (!own) {
        throw new Error(
          `The "${feature.id}" feature's "${name}" action has no address. Add it to the feature's http, or make it serverOnly.`
        )
      }
      return {
        target: { feature, name, action, http: own },
        label: `"${feature.id}" action "${name}"`,
        method: own.method,
        path: own.path,
        mayBeRoot: true
      }
    })
  )
}

async function readBody(request: Request, limit: number): Promise<string> {
  const tooLarge = () =>
    new BetterAppsError("PAYLOAD_TOO_LARGE", `The request body is larger than ${limit} bytes.`, { status: 413 })
  if (Number(request.headers.get("content-length") ?? 0) > limit) {
    throw tooLarge()
  }
  if (!request.body) {
    return ""
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

const notJson = () =>
  new BetterAppsError("UNSUPPORTED_MEDIA_TYPE", "Send the input as application/json.", { status: 415 })

async function readJson(request: Request, limit: number): Promise<unknown> {
  // Requiring JSON keeps cross-site forms from calling actions, since browsers preflight JSON requests. They preflight
  // every method here but `POST`, so another one may leave out a body it has nothing to say in, and its type.
  const type = request.headers.get("content-type")
  const mayBeEmpty = type === null && request.method !== "POST"
  if (!mayBeEmpty && !/^application\/json\b/i.test(type ?? "")) {
    throw notJson()
  }
  const body = await readBody(request, limit)
  if (body.trim() === "") {
    return undefined
  }
  if (mayBeEmpty) {
    throw notJson()
  }
  try {
    return JSON.parse(body)
  } catch (error) {
    throw new BetterAppsError("INVALID_INPUT", "The request body isn't valid JSON.", { cause: error })
  }
}

const wrongField = (field: string, message: string) =>
  new BetterAppsError("INVALID_INPUT", message, { issues: [{ message, path: [field] }] })

function parseField(field: string, text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw wrongField(field, `"${field}" isn't valid JSON.`)
  }
}

/** Reads the text an address carries for a field as the kind of value the call takes there. */
function readField(field: string, texts: readonly string[], kind: QueryKind | undefined): unknown {
  const [text = ""] = texts
  if (kind === "list") {
    // An empty list is sent as one empty value, so it isn't taken for a field that was left out.
    return texts.length === 1 && text === "" ? [] : texts
  }
  if (texts.length > 1) {
    throw wrongField(field, `Send "${field}" once.`)
  }
  switch (kind) {
    case "number":
      // Text that isn't a number stays text, so the action's own schema says what's wrong with it.
      return /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text) ? Number(text) : text
    case "boolean":
      return text === "true" || text === "false" ? text === "true" : text
    case "nullable":
      return text === "" ? null : text
    case "json":
      return parseField(field, text)
    default:
      return text
  }
}

/** Reads a call's input from its request: the path, the headers it names, and the query or the JSON body. */
export async function readInput(
  request: Request,
  url: URL,
  { target: { http }, method }: Endpoint<ActionTarget>,
  params: Readonly<Record<string, string>>,
  maxBodySize: number
): Promise<unknown> {
  // Input in a place the call doesn't read is refused, so nobody takes a filter or a version check for one that counted.
  let sent: unknown
  const { searchParams } = url
  if (readsAddress(method)) {
    if ((await readBody(request, maxBodySize)).trim() !== "") {
      throw new BetterAppsError("INVALID_INPUT", "Send the input in the address, not in a body.")
    }
    const { query = {} } = http
    const kindOf = (field: string) => (Object.hasOwn(query, field) ? query[field] : undefined)
    sent = Object.fromEntries(
      [...new Set(searchParams.keys())].map((field) => [
        field,
        readField(field, searchParams.getAll(field), kindOf(field))
      ])
    )
  } else {
    const [field] = searchParams.keys()
    if (field !== undefined) {
      throw wrongField(field, "Send the input in the body, not in the address.")
    }
    sent = (await readJson(request, maxBodySize)) ?? {}
    if (typeof sent !== "object" || Array.isArray(sent)) {
      throw new BetterAppsError("INVALID_INPUT", "Send the input as a JSON object.")
    }
  }
  const input = { ...(sent as Record<string, unknown>) }
  const placeField = (field: string, text: string | null, place: string, isJson = false) => {
    // One place for each field, so a request can't name two, and a secret sent in an address is noticed.
    if (Object.hasOwn(input, field)) {
      throw wrongField(field, `Send "${field}" in ${place} only.`)
    }
    if (text !== null) {
      input[field] = isJson ? parseField(field, text) : text
    }
  }
  for (const [field, text] of Object.entries(params)) {
    placeField(field, text, "the path")
  }
  for (const [field, header] of Object.entries(http.headers ?? {})) {
    const { name, kind } = typeof header === "string" ? { name: header, kind: "text" } : header
    placeField(field, request.headers.get(name), `the ${name} header`, kind === "json")
  }
  return input
}

/** Fills in where to read what a call made, or returns `undefined` when its output doesn't name it. */
function locate(created: string, output: unknown): string | undefined {
  let isNamed = true
  const path = created.replace(/:([^/]+)/g, (_, keys: string) => {
    const value = keys
      .split(".")
      .reduce<unknown>((parent, key) => (parent as Record<string, unknown> | null | undefined)?.[key], output)
    isNamed &&= typeof value === "string" || typeof value === "number"
    return encodeURIComponent(String(value))
  })
  return isNamed ? path : undefined
}

/** Answers a call with its output: 201 for something new, 204 for nothing, and 200 for the rest. */
export function answer(output: unknown, http: ActionHttp, featurePath: string): Response {
  if (output === undefined) {
    return new Response(null, { status: 204 })
  }
  const location = http.created === undefined ? undefined : locate(http.created, output)
  return location === undefined
    ? Response.json(output)
    : Response.json(output, { status: 201, headers: { location: `${featurePath}${location}` } })
}
