import { suggestMentions as suggestUsers } from "@better-apps/mentions"
import {
  isInOwningOrg,
  lookupProfiles,
  type Actor,
  type BetterAppsEvent,
  type FieldValue,
  type UserProfile,
  type Where
} from "better-apps"
import { accessTo, canViewThread as canView, orgOf, requireView, subjectOf, viewThreads, visibleTo } from "./access.js"
import { viewerOf, type Viewer } from "./authors.js"
import { fieldValue, limits } from "./content.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { CommentsError } from "./errors.js"
import type { CommentEventData, ThreadEventData } from "./events.js"
import type {
  CommentTarget,
  CountThreadsInput,
  ListCommentsInput,
  ListThreadsInput,
  SuggestMentionsForNewThreadInput,
  SuggestMentionsInput,
  ThreadTarget
} from "./options.js"
import { forbid, loadComment, loadThread, mentionScope, threadAccess, type Config, type Context } from "./runtime.js"
import { commentModel, threadModel, type Comment, type CommentThread } from "./schema.js"
import { commentUsers, showComment, showThread, threadUsers, type ShownComment, type ShownThread } from "./shown.js"

/** A page of threads, with the users they name. */
export interface ThreadPage<Thread = ShownThread> {
  threads: Thread[]
  /** Where the next page starts, or `null` on the last one. */
  cursor: string | null
  /** Names and avatars by user id. Users the identity adapter can't find are missing; show them as "Former user". */
  users: Record<string, UserProfile>
  /** Who's reading, and what they may do with the record's default threads. */
  viewer: Viewer
}

/** A page of a thread's comments, oldest first, with the users they name. */
export interface CommentPage<Message = ShownComment> {
  comments: Message[]
  /** Where the next page starts, or `null` on the last one. `listComments` takes it. */
  cursor: string | null
  /** Names and avatars by user id. Users the identity adapter can't find are missing; show them as "Former user". */
  users: Record<string, UserProfile>
  /** Who's reading, and what they may do with the thread. */
  viewer: Viewer
}

/** A thread with the first page of its comments. */
export interface ThreadWithComments<Thread = ShownThread, Message = ShownComment> extends CommentPage<Message> {
  thread: Thread
}

/** One comment, with the users it names. */
export interface CommentWithUsers<Message = ShownComment> {
  comment: Message
  /** Names and avatars by user id. Users the identity adapter can't find are missing; show them as "Former user". */
  users: Record<string, UserProfile>
  /** Who's reading, and what they may do with the comment's thread. */
  viewer: Viewer
}

/** How many threads a record has, counting only visibilities the caller can see. */
export interface ThreadCounts {
  /** The threads that aren't resolved. */
  open: number
  /** Open and resolved threads together. */
  total: number
}

export async function listThreads(config: Config, context: Context): Promise<ThreadPage> {
  const input = context.input as ListThreadsInput
  const { subjectType, subjectId, sort = "lastActivityAt", limit = limits.threadsPerPage } = input
  const rules = subjectOf(config.subjects, subjectType)
  const ref = { subjectType, subjectId }
  const access = await accessTo(rules, context.subjects, context, ref, "default")
  requireView(access)
  const orgId = await orgOf(context.subjects, context, ref)
  let visibilities: string[] = ["default"]
  if (context.trusted) {
    visibilities = ["default", ...Object.keys(rules.visibility ?? {})]
  } else if (context.actor && !access.asPublic) {
    visibilities = await visibleTo(rules, context.subjects, { actor: context.actor, subjectType, subjectId }, orgId)
  }
  const where: Where[] = [
    { field: "orgId", value: orgId },
    { field: "subjectType", value: subjectType },
    { field: "subjectId", value: subjectId },
    { field: "visibility", operator: "in", value: visibilities }
  ]
  if (input.status) {
    where.push({ field: "status", value: input.status })
  }
  if (input.anchorKind !== undefined) {
    where.push({ field: "anchorKind", value: input.anchorKind })
  }
  if (input.hasAnchor !== undefined) {
    where.push({ field: "anchorKind", operator: input.hasAnchor ? "ne" : "eq", value: null })
  }
  for (const [field, value] of Object.entries(input.additionalFields ?? {})) {
    const declared = Object.hasOwn(config.threadFields, field) ? config.threadFields[field] : undefined
    if (!declared?.index) {
      throw new CommentsError(
        "INVALID_INPUT",
        `Threads can't be filtered by "${field}"; only indexed additional fields.`
      )
    }
    where.push({ field, value: value === null ? null : (fieldValue(field, declared, value) as FieldValue) })
  }
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor, sort)
  const rows = await context.db.findMany<CommentThread>({
    model: threadModel,
    where,
    sortBy: [
      { field: sort, direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    after: after && { [sort]: after.time, id: after.id },
    limit: limit + 1
  })
  const threads = rows.slice(0, limit)
  const last = threads.at(-1)
  const cursor = rows.length > limit && last ? encodeCursor(last[sort], last.id, sort) : null
  return {
    threads: threads.map((thread) => showThread(access, thread)),
    cursor,
    users: access.asPublic ? {} : await lookupProfiles(context.identity, threads.flatMap(threadUsers)),
    viewer: await viewerOf(context, access, ref)
  }
}

/** A thread the caller can see, with how they see it. */
async function viewedThread(config: Config, context: Context, threadId: string) {
  const thread = await loadThread(context, threadId)
  const { access } = await threadAccess(config, context, thread)
  requireView(access)
  return { thread, access }
}

/** A page of a thread's comments. `named` are users its answer names besides the ones in the comments. */
async function readComments(
  config: Config,
  context: Context,
  { thread, access }: Awaited<ReturnType<typeof viewedThread>>,
  { cursor, limit = limits.commentsPerPage }: Omit<ListCommentsInput, "threadId"> = {},
  named: readonly string[] = []
): Promise<CommentPage> {
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const rows = await context.db.findMany<Comment>({
    model: commentModel,
    where: [{ field: "threadId", value: thread.id }],
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ],
    after: after && { createdAt: after.time, id: after.id },
    limit: limit + 1
  })
  const comments = rows.slice(0, limit)
  const last = comments.at(-1)
  const users = await lookupProfiles(context.identity, [
    ...(access.asPublic ? [] : named),
    ...commentUsers(config, comments)
  ])
  return {
    comments: comments.map((comment) => showComment(config, access, comment, users)),
    cursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    users: access.asPublic ? {} : users,
    viewer: await viewerOf(context, access, thread)
  }
}

export async function getThread(config: Config, context: Context): Promise<ThreadWithComments> {
  const { threadId } = context.input as ThreadTarget
  const viewed = await viewedThread(config, context, threadId)
  const { thread, access } = viewed
  const page = await readComments(config, context, viewed, {}, threadUsers(thread))
  return { thread: showThread(access, thread), ...page }
}

export async function listComments(config: Config, context: Context): Promise<CommentPage> {
  const { threadId, ...page } = context.input as ListCommentsInput
  return readComments(config, context, await viewedThread(config, context, threadId), page)
}

export async function getComment(config: Config, context: Context): Promise<CommentWithUsers> {
  const { commentId } = context.input as CommentTarget
  const comment = await loadComment(context, commentId)
  const thread = await loadThread(context, comment.threadId)
  const { access } = await threadAccess(config, context, thread)
  requireView(access, "comment")
  const users = await lookupProfiles(context.identity, commentUsers(config, [comment]))
  return {
    comment: showComment(config, access, comment, users),
    users: access.asPublic ? {} : users,
    viewer: await viewerOf(context, access, thread)
  }
}

export async function countThreads(
  config: Config,
  context: Context
): Promise<{ counts: Record<string, ThreadCounts | null> }> {
  const input = context.input as CountThreadsInput
  const { subjectType } = input
  const rules = subjectOf(config.subjects, subjectType)
  const subjectIds = [...new Set(input.subjectIds)]
  const { actor } = context
  let allowed: readonly boolean[] = subjectIds.map(() => true)
  // Subjects seen only through a grant the request carries, such as a share link, count their default threads.
  const granted = new Set<string>()
  if (!context.trusted) {
    allowed = await context.subjects.canViewMany(subjectIds.map((subjectId) => ({ actor, subjectType, subjectId })))
    const refused = subjectIds.filter((_, index) => !allowed[index])
    const { request } = context
    if (request && refused.length > 0) {
      const reached = await context.subjects.canViewMany(
        refused.map((subjectId) => ({ actor, subjectType, subjectId, request }))
      )
      for (const [index, subjectId] of refused.entries()) {
        if (reached[index]) {
          granted.add(subjectId)
        }
      }
      allowed = subjectIds.map((subjectId, index) => allowed[index] === true || granted.has(subjectId))
    }
  }
  const viewable = subjectIds.filter((_, index) => allowed[index])
  const allVisibilities = ["default", ...Object.keys(rules.visibility ?? {})]
  const visibleOn = async (subjectId: string, orgId: string) => {
    if (context.trusted) {
      return allVisibilities
    }
    return actor && !granted.has(subjectId)
      ? visibleTo(rules, context.subjects, { actor, subjectType, subjectId }, orgId)
      : ["default"]
  }
  const details = new Map(
    await Promise.all(
      viewable.map(async (subjectId) => {
        const orgId = await orgOf(context.subjects, context, { subjectType, subjectId })
        const visible = new Set(await visibleOn(subjectId, orgId))
        const tally: ThreadCounts = { open: 0, total: 0 }
        return [subjectId, { orgId, visible, tally }] as const
      })
    )
  )
  const groups =
    viewable.length === 0
      ? []
      : await context.db.countGroups({
          model: threadModel,
          where: [
            { field: "subjectType", value: subjectType },
            { field: "subjectId", operator: "in", value: viewable }
          ],
          groupBy: ["orgId", "subjectId", "visibility", "status"]
        })
  for (const { group, count } of groups) {
    const detail = details.get(String(group.subjectId))
    if (detail && group.orgId === detail.orgId && detail.visible.has(String(group.visibility))) {
      detail.tally.total += count
      detail.tally.open += group.status === "open" ? count : 0
    }
  }
  return {
    counts: Object.fromEntries(subjectIds.map((subjectId) => [subjectId, details.get(subjectId)?.tally ?? null]))
  }
}

export async function suggestMentions(config: Config, context: Context): Promise<{ users: UserProfile[] }> {
  const { threadId, query } = context.input as SuggestMentionsInput
  return suggestIn(config, context, await loadThread(context, threadId), query)
}

export async function suggestMentionsForNewThread(config: Config, context: Context): Promise<{ users: UserProfile[] }> {
  const { subjectType, subjectId, query } = context.input as SuggestMentionsForNewThreadInput
  subjectOf(config.subjects, subjectType)
  const now = context.now
  // Suggestions for a new thread are checked as if it were a default thread on the subject.
  const thread: CommentThread = {
    id: "",
    orgId: await orgOf(context.subjects, context, { subjectType, subjectId }),
    subjectType,
    subjectId,
    visibility: "default",
    anchorKind: null,
    anchor: null,
    anchorVersion: null,
    status: "open",
    resolvedAt: null,
    resolvedBy: null,
    resolvedByType: null,
    createdBy: "",
    createdByType: "user",
    createdAt: now,
    lastActivityAt: now,
    commentCount: 0,
    metadata: null
  }
  return suggestIn(config, context, thread, query)
}

async function suggestIn(config: Config, context: Context, thread: CommentThread, query: string) {
  const { access } = await threadAccess(config, context, thread)
  requireView(access)
  // Suggestions list an organization's members, which is more than people outside it may see, such as on a public page.
  const { actor, trusted } = context
  const isMember = trusted || (actor !== null && isInOwningOrg(actor, thread.orgId))
  forbid(isMember && !access.asPublic, "You can't mention people here.")
  forbid(access.comment, "You can't comment here.")
  return { users: await suggestUsers(mentionScope(config, context, thread), query, limits.suggestions) }
}

/** Whether someone can see a thread, for other features' recipient checks, such as notifications. */
export async function canViewThread(config: Config, context: Context): Promise<boolean> {
  const input = context.input as { actor: Actor | null; thread?: ShownThread; threadId?: string }
  const thread =
    input.thread ??
    (await context.db.findOne<CommentThread>({
      model: threadModel,
      where: [{ field: "id", value: input.threadId ?? "" }]
    }))
  if (!thread) {
    return false
  }
  // A thread from an answer has `null` where the table has `""`.
  return canView(config.subjects, context.subjects, input.actor, { ...thread, orgId: thread.orgId ?? "" })
}

/** An event a browser may see, from `toClientEvent`. */
export type ClientEvent =
  | {
      id: string
      type: "thread.created" | "comment.created" | "comment.edited" | "comment.deleted" | "comment.mentioned"
      thread: ShownThread
      comment: ShownComment
    }
  | {
      id: string
      type: "thread.updated" | "thread.resolved" | "thread.reopened" | "thread.anchorUpdated" | "thread.deleted"
      thread: ShownThread
    }

const commentEventTypes = new Set([
  "thread.created",
  "comment.created",
  "comment.edited",
  "comment.deleted",
  "comment.mentioned"
])
const threadEventTypes = new Set([
  "thread.updated",
  "thread.resolved",
  "thread.reopened",
  "thread.anchorUpdated",
  "thread.deleted"
])

/** Someone a live updates feature sends events to, with the request they connected with. */
export interface LiveViewer {
  /** Who's connected: a signed-in user, or `null` for a signed-out visitor. */
  actor: Actor | null
  /** Their request, so what's shared with it, such as a link they opened, counts as it does for reads. */
  request?: Request | null | undefined
}

/**
 * Turns a server event into one a viewer's browser may see, for a live updates feature. It returns `null` when the
 * viewer can't see the thread, and leaves out previous bodies and anchors. Threads and comments keep the fields reads
 * return to that viewer, whether a comment is theirs included, so applying an event never blanks what a read showed.
 * `comment.mentioned` only reaches the user it mentions. With the viewer's `request`, what's shared with it, such as a
 * link they opened, counts as it does for reads.
 */
export async function toClientEvent(config: Config, context: Context): Promise<ClientEvent | null> {
  const { event, viewer, request } = context.input as {
    event: BetterAppsEvent
    viewer: Actor | null
    request?: Request | null | undefined
  }
  const [shown] = await clientEvents(config, context, event, [{ actor: viewer, request }])
  return shown ?? null
}

/** `toClientEvent` for many viewers, in order, with their access checked together and what's shared read once. */
export async function toClientEvents(config: Config, context: Context): Promise<(ClientEvent | null)[]> {
  const { event, viewers } = context.input as { event: BetterAppsEvent; viewers: readonly LiveViewer[] }
  return clientEvents(config, context, event, viewers)
}

async function clientEvents(
  config: Config,
  context: Context,
  event: BetterAppsEvent,
  viewers: readonly LiveViewer[]
): Promise<(ClientEvent | null)[]> {
  const none = viewers.map(() => null)
  if (event.feature !== "comments" || (!commentEventTypes.has(event.type) && !threadEventTypes.has(event.type))) {
    return none
  }
  const data = event.data as ThreadEventData & Partial<CommentEventData> & { userId?: string }
  const reached = viewers.map(
    ({ actor }) => event.type !== "comment.mentioned" || (actor !== null && actor.userId === data.userId)
  )
  const asked = viewers.flatMap((viewer, index) => (reached[index] ? [index] : []))
  const views = await viewThreads(
    config.subjects,
    context.subjects,
    asked.map((index) => ({
      actor: viewers[index]?.actor ?? null,
      thread: data.thread,
      request: viewers[index]?.request
    }))
  )
  const viewOf = new Map(asked.map((index, position) => [index, views[position] ?? null]))
  // Names are looked up once, for viewers who get them in place of user ids.
  const users =
    data.comment && views.some((view) => view?.asPublic)
      ? await lookupProfiles(context.identity, commentUsers(config, [data.comment]))
      : {}
  return viewers.map((_, index) => {
    const view = viewOf.get(index)
    if (!view) {
      return null
    }
    const { id, type } = event
    const thread = showThread(view, data.thread)
    return data.comment && commentEventTypes.has(type)
      ? ({ id, type, thread, comment: showComment(config, view, data.comment, users) } as ClientEvent)
      : ({ id, type, thread } as ClientEvent)
  })
}
