import {
  BetterAppsError,
  defineFeature,
  defineAction,
  maxIdLength,
  type Actor,
  type ManagedFeature,
  type Share,
  type ActionContext
} from "better-apps"
import { z } from "zod"
import { roomHost, type HostOptions, type Host, type HostedRoom } from "./host.js"
import { collaborationHttp } from "./http.js"
import { checkRooms, type Ref, type Schema, type Ticket } from "./schema.js"
export { roomHost }
export { type Guard, type Host, type HostOptions, type Admission, type HostedRoom } from "./host.js"
export type { Ticket, RecordKey, Ref, RoomRules, Schema, SignalOptions } from "./schema.js"
export type SubjectRules<S extends Schema = Schema> = HostedRoom<S> & {
  canJoin?: (args: Ref & { actor: Actor }) => boolean | Promise<boolean>
  canPublish?: (args: Ref & { actor: Actor }) => boolean | Promise<boolean>
  canEdit?: (args: Ref & { actor: Actor }) => boolean | Promise<boolean>
  canJoinWhenShared?: (args: Ref & { actor: Actor | null; share: Share }) => boolean | Promise<boolean>
}
export type CollaborationOptions<S extends Record<string, Schema> = Record<string, Schema>> = {
  host: Host
  subjects: { readonly [K in keyof S]: SubjectRules<S[K]> }
}
const input = z.strictObject({
  subjectType: z.string().min(1).max(maxIdLength),
  subjectId: z.string().min(1).max(maxIdLength),
  tab: z.string().min(1).max(64)
})
export type ConnectInput = z.infer<typeof input>
async function admit(
  { host, subjects: rules }: CollaborationOptions,
  ctx: ActionContext<ConnectInput>
): Promise<Ticket> {
  const {
    actor,
    subjects,
    request,
    input: { subjectType, subjectId, tab }
  } = ctx
  if (!Object.hasOwn(rules, subjectType)) {
    throw new BetterAppsError("INVALID_INPUT", "Unknown collaboration subject.")
  }
  const config = rules[subjectType]!
  const ref = { subjectType, subjectId }
  const record = { ...ref, organizationId: await subjects.getOrgId(ref, actor) }
  const checked = await host.guard(record)
  let user: string | undefined,
    edit = false,
    hidden = true,
    observer = true,
    name = ""
  if (
    actor &&
    (await subjects.canView(actor, ref)) &&
    (config.canJoin ? await config.canJoin({ ...ref, actor }) : !(await subjects.isPublic(ref)))
  ) {
    user = "user:" + actor.userId
    const publish = await config.canPublish?.({ ...ref, actor })
    hidden = !!actor.anonymous && publish !== true
    observer = hidden || publish === false
    edit = !hidden && !!config.sharedFields && !!(await config.canEdit?.({ ...ref, actor }))
    const list = await ctx.identity.getUsers?.([actor.userId])
    name = list?.find((x) => x.id === actor.userId)?.name ?? ""
  } else if (config.canJoinWhenShared) {
    const { shares, author } = await subjects.getVisitor(ref, { actor, request })
    for (const share of shares) {
      if (author && (await config.canJoinWhenShared({ ...ref, actor, share }))) {
        const id = author.type === "user" ? author.userId : author.id
        if (id) {
          user = author.type + ":" + id
          break
        }
      }
    }
  }
  if (!user || record.organizationId !== (await subjects.getOrgId(ref, actor))) {
    throw new BetterAppsError(actor ? "FORBIDDEN" : "UNAUTHENTICATED", "You can't join this room.")
  }
  return host.issue(record, checked, config, { actor: user, tab, edit, observer, hidden, name: name.slice(0, 100) })
}

/** A managed provider resolves private transport and the public socket address on the server. */
export type RoomBinding = (request?: Request) => Omit<HostOptions, "deployment">

type Subjects<S extends Record<string, Schema>> = CollaborationOptions<S>["subjects"]
type Feature<S extends Record<string, Schema>> = ReturnType<typeof createFeature<S>>

/** Declare record rooms with an explicit host or let the deployment provider bind the room service. */
export function collaboration<const S extends Record<string, Schema>>(options: CollaborationOptions<S>): Feature<S>
export function collaboration<const S extends Record<string, Schema>>(options: {
  subjects: Subjects<S>
  host?: never
}): ManagedFeature<Feature<S>>
export function collaboration<const S extends Record<string, Schema>>({
  host,
  subjects
}: {
  host?: Host
  subjects: Subjects<S>
}): Feature<S> | ManagedFeature<Feature<S>> {
  checkRooms(subjects)
  if (host) {
    return createFeature<S>(subjects, () => host)
  }
  return {
    definition: {
      id: "collaboration",
      usesSubjects: Object.keys(subjects),
      requires: ["rooms"]
    },
    bind(provider, project) {
      const binding = provider.binding("rooms") as RoomBinding
      return createFeature<S>(subjects, (request) => roomHost({ ...binding(request), deployment: project }))
    }
  }
}

function createFeature<S extends Record<string, Schema>>(subjects: Subjects<S>, resolve: (request?: Request) => Host) {
  return defineFeature({
    id: "collaboration",
    http: collaborationHttp,
    usesSubjects: Object.keys(subjects) as (keyof S & string)[],
    options: { subjects: Object.keys(subjects) },
    actions: {
      /**
       * Request a single-use ticket for a record's collaboration room.
       *
       * @throws INVALID_INPUT The subject type or tab identifier is invalid.
       * @throws UNAUTHENTICATED This record requires a signed-in participant or a valid share.
       * @throws FORBIDDEN The caller cannot join this room.
       */
      connect: defineAction({
        input,
        handler: async (ctx) => admit({ host: resolve(ctx.request ?? undefined), subjects }, ctx)
      })
    }
  })
}
