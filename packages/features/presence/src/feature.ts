import {
  type ManagedFeature,
  type BetterAppsFeature,
  type DeploymentProvider,
  BetterAppsError,
  defineAction,
  defineFeature,
  defineRoute,
  maxIdLength,
  type ActionContext,
  type StandardSchemaV1
} from "better-apps"
import { z } from "zod"
import { arrivalOf } from "./access.js"
import type { PresenceRooms, RoomRef } from "./adapter.js"
import { randomHex } from "./admission.js"
import { PresenceError } from "./errors.js"
import { presenceHttp } from "./http.js"
import { limits } from "./limits.js"
import { measured } from "./measured.js"
import type { Person, PresenceOptions, PresenceRules, TypesOf } from "./options.js"
import { resolveSubjects, wholeNumber } from "./rules.js"

const subject = z.strictObject({
  subjectType: z.string().min(1).max(maxIdLength),
  subjectId: z.string().min(1).max(maxIdLength)
})
const orgId = z.string().max(maxIdLength).nullable().optional()
const inputs = {
  connect: subject.extend({ tab: z.string().min(1).max(64).optional() }),
  list: subject.extend({ orgId }),
  disconnect: subject.extend({ orgId, userId: z.string().min(1).max(maxIdLength).optional() })
}

/** A record whose room is asked about. */
export interface PresenceSubject<SubjectType extends string = string> {
  /** What kind of record it is, such as `invoice`. */
  subjectType: SubjectType
  /** The record's id in the app. */
  subjectId: string
}

/** The input of `connect`. */
export interface ConnectInput<SubjectType extends string = string> extends PresenceSubject<SubjectType> {
  /** Names the browser tab, so joining again takes the place of its earlier connection. */
  tab?: string | undefined
}

/** How a page opens its connection to a room. */
export interface ConnectResult {
  /** The WebSocket's address. */
  url: string
  /** Works once, within a minute, as the `ticket.<ticket>` subprotocol beside `better-apps-presence`. */
  ticket: string
}

/** The input of `list`. */
export interface ListPresenceInput<SubjectType extends string = string> extends PresenceSubject<SubjectType> {
  /** The organization whose room to use. The default is the record's current one. */
  orgId?: string | null | undefined
}

/** The input of `disconnect`. */
export interface DisconnectInput<SubjectType extends string = string> extends ListPresenceInput<SubjectType> {
  /** Closes only this user's connections. */
  userId?: string | undefined
}

/** The feature's options, checked. */
interface Config {
  rooms: PresenceRooms
  subjects: Readonly<Record<string, PresenceRules>>
  accessTtlMs: ReadonlyMap<string, number>
  path: string
  baseUrl: string | null
}

function resolvePath(path: string): string {
  const trimmed = `/${path.replace(/^\/+|\/+$/g, "")}`
  if (!/^(?:\/[\w\-.~!$&'()*+,;=@]+)+$/.test(trimmed)) {
    throw new Error(`The presence \`path\` "${path}" must be a path such as "/api/apps/presence".`)
  }
  return trimmed
}

function resolveBaseUrl(baseUrl: string): string {
  const url = new URL(baseUrl)
  if (!/^https?:$/.test(url.protocol) || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`The presence \`baseUrl\` "${baseUrl}" must be an origin, such as "https://app.example.com".`)
  }
  return url.origin
}

function resolve(options: PresenceOptions): Config {
  const { adapter, subjects } = options
  if (Object.keys(subjects).length === 0) {
    throw new Error("Presence needs at least one subject type.")
  }
  // Checks the rooms' own settings, even when the rooms are in another app.
  resolveSubjects(subjects)
  const ttl = Object.entries(subjects).map(([type, { accessTtl = limits.accessTtl }]) => {
    const name = `The "${type}" subject type's \`accessTtl\``
    return [type, wholeNumber(name, accessTtl, 180, 24 * 60 * 60) * 1000] as const
  })
  return {
    rooms: adapter.createRooms({ subjects }),
    subjects,
    accessTtlMs: new Map(ttl),
    path: resolvePath(options.path ?? "/api/apps/presence"),
    baseUrl: options.baseUrl === undefined ? null : resolveBaseUrl(options.baseUrl)
  }
}

function rulesOf({ subjects }: Config, subjectType: string): PresenceRules {
  if (!Object.hasOwn(subjects, subjectType)) {
    throw new PresenceError("INVALID_INPUT", `Presence isn't set up for the "${subjectType}" subject type.`)
  }
  return subjects[subjectType] as PresenceRules
}

const sleep = async (ms: number) => new Promise<void>((done) => void setTimeout(done, ms))

/** The address of one of this app's own rooms: the origin the app was asked at, unless it says another. */
function addressOf({ path, baseUrl }: Config, room: string, request: Request | null): string {
  const origin = baseUrl ?? (request ? new URL(request.url).origin : "")
  return `${origin.replace(/^http/, "ws")}${path}/rooms/${encodeURIComponent(room)}`
}

/** How often access is checked again when the app disconnects someone while they join. */
const attempts = 3

async function connect(config: Config, context: ActionContext<unknown>): Promise<ConnectResult> {
  const { subjectType, subjectId, tab = randomHex(16) } = context.input as ConnectInput
  const rules = rulesOf(config, subjectType)
  const ref = { subjectType, subjectId }
  for (let attempt = 1; ; attempt += 1) {
    // Taken before the rules run, so the room can tell whether they ran before the app disconnected someone.
    const checkedAt = Date.now()
    const arrival = await arrivalOf(rules, context, ref)
    const room = { ...ref, orgId: await context.subjects.getOrgId(ref, context.actor) }
    const ttl = config.accessTtlMs.get(subjectType) as number
    const answer = await config.rooms.join(room, { ...arrival, tab, checkedAt, ttl })
    if ("ticket" in answer) {
      return { url: answer.url ?? addressOf(config, answer.room, context.request), ticket: answer.ticket }
    }
    if (answer.refused === "LIMIT_EXCEEDED") {
      throw new PresenceError("LIMIT_EXCEEDED", "Too many people have this open to show who's here.")
    }
    if (answer.refused === "RATE_LIMITED" || attempt === attempts) {
      // The room counts a minute of requests. After a disconnect, a second is enough.
      const retryAfter = (answer.refused === "RATE_LIMITED" ? 60_000 : limits.clockSkewMs) / 1000
      const text = "This page asked to join too often. It tries again shortly."
      throw new PresenceError("RATE_LIMITED", text, { retryAfter })
    }
    await sleep(limits.clockSkewMs)
  }
}

/** The route pages open their connections at. Rooms kept somewhere else, as in a rooms app, have their own address. */
function roomRoutes({ rooms, path }: Config) {
  const routes = {
    /**
     * Opens the WebSocket of a room, at the `url` and with the `ticket` that `connect` answers.
     *
     * It asks for two subprotocols: `better-apps-presence`, and `ticket.` followed by the ticket.
     */
    room: defineRoute({
      path: `${path}/rooms/:room`,
      method: "GET",
      docs: {
        params: { room: { description: "The room's name, as in the `url` that `connect` answers." } },
        headers: {
          Upgrade: { description: "`websocket`." },
          "Sec-WebSocket-Protocol": { description: "Such as `better-apps-presence, ticket.k3f9`." }
        },
        answers: {
          101: { description: "The connection is open." },
          403: { description: "The ticket ran out, or was used before." },
          404: { description: "There's no such room." },
          426: { description: "`INVALID_INPUT`: The request doesn't ask for a WebSocket." }
        }
      },
      handler: async ({ request, params, measure }) => {
        if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
          throw new BetterAppsError("INVALID_INPUT", "This address takes WebSocket connections.", { status: 426 })
        }
        return (
          (await measured(rooms, measure).open?.(request, params.room ?? "")) ?? new Response(null, { status: 404 })
        )
      }
    })
  }
  const none: Partial<typeof routes> = {}
  return rooms.open ? routes : none
}

async function roomOf(config: Config, { subjects, input }: ActionContext<unknown>): Promise<RoomRef> {
  const { subjectType, subjectId, orgId: given } = input as ListPresenceInput
  rulesOf(config, subjectType)
  const ref = { subjectType, subjectId }
  return { ...ref, orgId: given === undefined ? await subjects.getOrgId(ref) : given }
}

/** Shows who else has a record open, and what they're doing there. */
export function presence<const Options extends Omit<PresenceOptions, "adapter"> & { adapter?: never }>(
  options: Options
): ManagedFeature<PresenceFeature<Omit<Options, "adapter"> & Pick<PresenceOptions, "adapter">>>
export function presence<const Options extends PresenceOptions>(options: Options): PresenceFeature<Options>
export function presence(
  options: PresenceOptions | (Omit<PresenceOptions, "adapter"> & { adapter?: never })
): BetterAppsFeature | ManagedFeature {
  if (options.adapter === undefined) {
    return {
      definition: { id: "presence", requires: ["rooms"], usesSubjects: Object.keys(options.subjects) },
      bind: (provider: DeploymentProvider) =>
        createFeature({ ...options, adapter: provider.binding("rooms") as PresenceOptions["adapter"] })
    } satisfies ManagedFeature
  }
  return createFeature(options)
}

function createFeature<const Options extends PresenceOptions>(options: Options) {
  type Types = TypesOf<Options>
  type SubjectType = keyof Types & string
  type ListedPerson<Type extends SubjectType> = Person<Types[Type]["sharedMetadata"]>
  const config = resolve(options)
  const action = <Input, Output, ServerOnly extends boolean = false>(
    schema: StandardSchemaV1,
    run: (config: Config, context: ActionContext<unknown>) => Promise<Output>,
    serverOnly?: ServerOnly
  ) =>
    defineAction<StandardSchemaV1<Input, Input>, Output, ServerOnly>({
      input: schema as StandardSchemaV1<Input, Input>,
      serverOnly,
      handler: async (context) =>
        run({ ...config, rooms: measured(config.rooms, context.measure) }, context as ActionContext<unknown>)
    })

  return defineFeature({
    id: "presence",
    http: presenceHttp,
    usesSubjects: Object.keys(options.subjects) as SubjectType[],
    options,
    routes: roomRoutes(config),
    actions: {
      /**
       * Makes a ticket for a record's room, which shows who has the record open. Open a WebSocket at `url` with it.
       *
       * A ticket works once, within a minute.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see who's here.
       * @throws FORBIDDEN The caller can see the record, but not who's here.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws LIMIT_EXCEEDED Too many people have the record open.
       * @throws RATE_LIMITED This page asked too often.
       * @throws INVALID_INPUT The app has no presence on this `subjectType`.
       */
      connect: action<ConnectInput<SubjectType>, ConnectResult>(inputs.connect, connect),
      /** Everyone in a record's room, with `userId` filled in for users. */
      list: action<ListPresenceInput<SubjectType>, ListedPerson<SubjectType>[], true>(
        inputs.list,
        async (config, context) =>
          (await config.rooms.list(await roomOf(config, context))) as ListedPerson<SubjectType>[],
        true
      ),
      /** Closes a record's room, or one user's connections to it. Pages ask to join again. */
      disconnect: action<DisconnectInput<SubjectType>, void, true>(
        inputs.disconnect,
        async (config, context) => {
          const { userId = null } = context.input as DisconnectInput
          await config.rooms.disconnect(await roomOf(config, context), { userId })
        },
        true
      )
    }
  })
}

/** The presence feature as `presence()` returns it. */
export type PresenceFeature<Options extends PresenceOptions = PresenceOptions> = ReturnType<
  typeof createFeature<Options>
>
