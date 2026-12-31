import type { DatabaseAdapter } from "@better-apps/core"
import type { EmitOptions, EventData, NoEvents } from "./events.js"
import type { Actor, Identity } from "./identity.js"
import type { StandardSchemaV1 } from "./standard-schema.js"
import type { Subjects } from "./subjects.js"
import type { Measure } from "./telemetry.js"

/** The methods a route answers. `GET` routes also answer `HEAD`. */
export type RouteMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

/** What a route handler receives. */
export interface RouteContext<Events = NoEvents> {
  request: Request
  /** The request's URL, parsed, such as for its host. */
  url: URL
  /** The path's parameters, such as `code` for `/s/:code`, decoded. */
  params: Readonly<Record<string, string>>
  /**
   * The app's database. A `batch` or `batchWith` also writes the events the route has emitted so far, so they commit
   * together.
   */
  db: DatabaseAdapter
  identity: Identity
  /** Who can see the app's subjects. Pass the request to its checks for the person making it, so shares count. */
  subjects: Subjects
  now: Date
  /** The signed-in user, read from the request the first time it's called, or `null` when nobody is signed in. */
  getActor(): Promise<Actor | null>
  /**
   * Keeps work running after the response is sent, such as recording a click. Without the platform's `waitUntil`, the
   * response waits for it. A failure goes to the app's `onError` and never changes the response.
   */
  waitUntil(promise: Promise<unknown>): void
  /**
   * Records a piece of the feature's own work in the app's telemetry, such as a request to another server, and returns what
   * the work does. `measure("send", work)` in webhooks is called `webhooks.send` there.
   */
  measure: Measure
  /**
   * Emits one of the events the feature gives `setupFeature`, with no actor, and no author unless `options` names one. It's written to the
   * outbox with the route's next `db.batch`, or once the response is sent and the work handed to `waitUntil` is done,
   * then delivered to subscribers, or by the next `app.deliverEvents()` with `later`. Events nobody subscribes to are
   * dropped, and so are events not yet written when the handler throws.
   */
  emit<const Type extends keyof Events & string>(type: Type, data: EventData<Events[Type]>, options?: EmitOptions): void
}

/** A field of a route's path or query, or one of its headers, for its documentation. */
export interface RouteField {
  description: string
  /** Whether the route needs it. One in the path always is. */
  required?: boolean | undefined
  /** What it can be. The default is any text. */
  schema?: StandardSchemaV1 | undefined
}

/** A body a route takes or answers with, for its documentation. */
export interface RouteBody {
  /** Its media type, such as `application/json`. */
  type: string
  description?: string | undefined
  /** What it can be, when it's JSON. */
  schema?: StandardSchemaV1 | undefined
}

/** One of a route's answers, for its documentation. */
export interface RouteAnswer {
  description: string
  /** What each header it sends is for, by name. */
  headers?: Readonly<Record<string, string>> | undefined
  body?: RouteBody | undefined
}

/**
 * What a route takes and answers, for its OpenAPI spec. It documents the handler and checks nothing, since the handler
 * reads the request by itself. What the route is for, and the errors it throws, go in its doc comment.
 */
export interface RouteDocs {
  /** The path's parameters, such as `code` for `/s/:code`. */
  params?: Readonly<Record<string, RouteField>> | undefined
  query?: Readonly<Record<string, RouteField>> | undefined
  headers?: Readonly<Record<string, RouteField>> | undefined
  /** What the token is, for a route that needs an `Authorization: Bearer` header. */
  bearer?: string | undefined
  body?: RouteBody | undefined
  /** Its answers besides errors, by status. */
  answers: Readonly<Record<number, RouteAnswer>>
}

/**
 * A public page or endpoint a feature serves besides its actions, such as a short link's redirect or a file upload. Its
 * handler gets the request as it arrived, body unread, and its response goes out as it is.
 */
export interface RouteDefinition<Events = NoEvents> {
  /**
   * The path it answers, from the site's root, such as `/s/:code`. A segment that starts with `:` matches any one
   * segment and reaches the handler in `params`. It may sit under the app's `basePath`, such as
   * `/api/apps/attachments/files/:fileId/content`, and even share an action's address when each takes another method.
   */
  path: string
  method: RouteMethod
  docs?: RouteDocs | undefined
  handler(context: RouteContext<Events>): Response | Promise<Response>
}

/** Declares a route. One that emits events is declared with `setupFeature` instead. */
export function defineRoute(route: RouteDefinition): RouteDefinition {
  return route
}

/** An address ready to match: its method, its path's segments, and what answers it. */
export interface Endpoint<Target> {
  target: Target
  method: RouteMethod
  segments: readonly Segment[]
}

/** An address to compile. `label` names it in errors, such as `"links" route "open"`. */
export interface EndpointSource<Target> {
  target: Target
  label: string
  method: RouteMethod
  path: string
  /** Whether the path can be `/`, for the address its segments follow. Without it, `/` would be the site's own root. */
  mayBeRoot?: boolean | undefined
}

/** A path's segment: literal, or a parameter's name. */
export type Segment = { literal: string } | { param: string }

const paramName = /^[A-Za-z_]\w*$/
const literalSegment = /^[\w\-.~!$&'()*+,;=@]+$/

/** Splits a path into segments, or throws when the path can't be matched. */
function compile(path: string, where: string, mayBeRoot: boolean): Segment[] {
  if (path === "/" && mayBeRoot) {
    return []
  }
  if (!path.startsWith("/") || path === "/") {
    throw new Error(`${where} has the path "${path}", which must start with / and name at least one segment.`)
  }
  const params = new Set<string>()
  return path
    .slice(1)
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) {
        const name = segment.slice(1)
        if (!paramName.test(name) || params.has(name)) {
          throw new Error(`${where} has the path "${path}", whose parameter "${segment}" isn't a valid, unique name.`)
        }
        params.add(name)
        return { param: name }
      }
      if (!literalSegment.test(segment)) {
        throw new Error(`${where} has the path "${path}", with an empty or unescaped segment.`)
      }
      return { literal: segment }
    })
}

/** The shape two endpoints collide on: their method and segments, with every parameter alike. */
const shapeOf = (method: string, segments: readonly Segment[]) =>
  JSON.stringify([method, segments.map((segment) => ("literal" in segment ? segment.literal : null))])

/** Whether some address matches both paths. */
export const overlap = (a: readonly Segment[], b: readonly Segment[]): boolean =>
  a.length === b.length &&
  a.every((segment, index) => {
    const other = b[index] as Segment
    return !("literal" in segment) || !("literal" in other) || segment.literal === other.literal
  })

/**
 * Compiles endpoints so the most literal match wins: segments are compared in order, and a literal beats a parameter.
 * Throws for a malformed path, or two endpoints with the same method and shape.
 */
export function compileEndpoints<Target>(sources: readonly EndpointSource<Target>[]): Endpoint<Target>[] {
  const shapes = new Map<string, string>()
  const compiled = sources.map(({ target, label, method, path, mayBeRoot = false }) => {
    const segments = compile(path, `The ${label}`, mayBeRoot)
    const shape = shapeOf(method, segments)
    const taken = shapes.get(shape)
    if (taken) {
      throw new Error(`The ${label} has the same method and path as the ${taken}.`)
    }
    shapes.set(shape, label)
    return { target, method, segments }
  })
  const rank = ({ segments }: Endpoint<Target>) => segments.map((segment) => ("literal" in segment ? 0 : 1)).join("")
  return compiled.sort((a, b) => rank(a).localeCompare(rank(b)))
}

/** What matching a path found: an endpoint for the method, or only the methods the path allows. */
export type EndpointMatch<Target> =
  | { found: Endpoint<Target>; params: Record<string, string> }
  | { found: null; allowed: string[] }

/** Finds the endpoint for a request's method and its path's parts. `HEAD` matches `GET` endpoints. */
export function matchEndpoint<Target>(
  endpoints: readonly Endpoint<Target>[],
  method: string,
  parts: readonly string[]
): EndpointMatch<Target> {
  const allowed = new Set<string>()
  for (const endpoint of endpoints) {
    const params = paramsOf(endpoint.segments, parts)
    if (!params) {
      continue
    }
    if (endpoint.method === method || (method === "HEAD" && endpoint.method === "GET")) {
      return { found: endpoint, params }
    }
    allowed.add(endpoint.method)
    if (endpoint.method === "GET") {
      allowed.add("HEAD")
    }
  }
  return { found: null, allowed: [...allowed] }
}

function paramsOf(segments: readonly Segment[], parts: readonly string[]): Record<string, string> | null {
  if (segments.length !== parts.length) {
    return null
  }
  const params: Record<string, string> = {}
  for (const [index, segment] of segments.entries()) {
    const part = parts[index] as string
    if ("literal" in segment) {
      if (segment.literal !== part) {
        return null
      }
      continue
    }
    if (part === "") {
      return null
    }
    try {
      params[segment.param] = decodeURIComponent(part)
    } catch {
      // A malformed escape can't name anything.
      return null
    }
  }
  return params
}
