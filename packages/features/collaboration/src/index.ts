import {
  BetterAppsError,
  defineFeature,
  defineAction,
  maxIdLength,
  type Actor,
  type Share,
  type ActionContext
} from "better-apps"
import { z } from "zod"
import type { Host, HostedRoom } from "./host.js"
import { collaborationHttp } from "./http.js"
import { checkRooms, type Ref, type Schema, type Ticket } from "./schema.js"
export { roomHost, type Guard, type Host, type HostOptions, type Admission, type HostedRoom } from "./host.js"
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
/** Declare record rooms. All permissions are resolved on the application server. */
export function collaboration<const S extends Record<string, Schema>>(options: CollaborationOptions<S>) {
  checkRooms(options.subjects)
  return defineFeature({
    id: "collaboration",
    http: collaborationHttp,
    usesSubjects: Object.keys(options.subjects) as (keyof S & string)[],
    options: { subjects: Object.keys(options.subjects) },
    actions: {
      /**
       * Request a single-use ticket for a record's collaboration room.
       *
       * @throws INVALID_INPUT The subject type or tab identifier is invalid.
       * @throws UNAUTHENTICATED This record requires a signed-in participant or a valid share.
       * @throws FORBIDDEN The caller cannot join this room.
       */
      connect: defineAction({ input, handler: async (ctx) => admit(options, ctx) })
    }
  })
}
