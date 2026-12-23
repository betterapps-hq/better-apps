import { suggestMentions as suggestUsers } from "@better-apps/mentions"
import type { Actor, BetterAppsEvent, IdentityUser, Where } from "better-apps"
import { accessTo, canViewThread as canView, orgOf, requireView, subjectOf, viewThreads, visibleTo } from "./access.js"
import { viewerOf, type Viewer } from "./authors.js"
import { limits } from "./content.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { CommentsError } from "./errors.js"
import type { CommentEventData, ThreadEventData } from "./events.js"
import { forbid, loadThread, lookupUsers, mentionScope, threadAccess, type Config, type Context } from "./runtime.js"
import { commentModel, threadModel, type Comment, type CommentThread } from "./schema.js"
import { commentUsers, showComment, showThread, threadUsers, type ShownComment } from "./shown.js"

/** A page of threads, with the users they name. */
export interface ThreadPage<Thread = CommentThread> {
  threads: Thread[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
  /** Names and avatars by user id. Users the identity adapter can't find are missing; show them as "Former user". */
  users: Record<string, IdentityUser>
  /** Who's reading, and what they may do with the record's default threads. */
  viewer: Viewer
}

/** A thread with a page of its comments, oldest first. */
export interface ThreadWithComments<Thread = CommentThread, Message = Comment> {
  thread: Thread
  comments: ShownComment<Message>[]
  cursor: string | null
  users: Record<string, IdentityUser>
  /** Who's reading, and what they may do with the thread. */
  viewer: Viewer
}

function pageSize(requested: number | undefined, fallback: number): number {
  return requested ?? fallback
}

export async function listThreads(config: Config, context: Context): Promise<ThreadPage> {
  const input = context.input as {
    subjectType: string
    subjectId: string
    status?: "open" | "resolved" | undefined
    anchorKind?: string | null | undefined
    where?: Record<string, string | number | boolean | null> | undefined
    order?: "activity" | "created" | undefined
    cursor?: string | undefined
    limit?: number | undefined
  }
  const { subjectType, subjectId } = input
  const rules = subjectOf(config.subjects, subjectType)
  const ref = { subjectType, subjectId }
  const access = await accessTo(rules, context.subjects, context, ref, "default")
  let visibilities: string[] = ["default"]
  if (context.trusted) {
    visibilities = ["default", ...Object.keys(rules.visibility ?? {})]
  } else if (context.actor && access.view && !access.asPublic) {
    visibilities = await visibleTo(rules, { actor: context.actor, subjectType, subjectId })
  }
  requireView(access)
  const orgId = await orgOf(context.subjects, context, ref)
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
  for (const [field, value] of Object.entries(input.where ?? {})) {
    if (!Object.hasOwn(config.threadFields, field) || !config.threadFields[field]?.index) {
      throw new CommentsError(
        "INVALID_INPUT",
        `Threads can't be filtered by "${field}"; only indexed additional fields.`
      )
    }
    where.push({ field, value })
  }
  const orderField = input.order === "created" ? "createdAt" : "lastActivityAt"
  const limit = pageSize(input.limit, limits.threadsPerPage)
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
  const rows = await context.db.findMany<CommentThread>({
    model: threadModel,
    where,
    sortBy: [
      { field: orderField, direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    after: after && { [orderField]: after.time, id: after.id },
    limit: limit + 1
  })
  const threads = rows.slice(0, limit)
  const last = threads.at(-1)
  const cursor = rows.length > limit && last ? encodeCursor(last[orderField], last.id) : null
  return {
    threads: threads.map((thread) => showThread(access, thread)),
    cursor,
    users: access.asPublic ? {} : await lookupUsers(context, threads.flatMap(threadUsers)),
    viewer: await viewerOf(context, access, ref)
  }
}

export async function getThread(config: Config, context: Context): Promise<ThreadWithComments> {
  const input = context.input as { threadId: string; cursor?: string | undefined; limit?: number | undefined }
  const thread = await loadThread(context, input.threadId)
  const { access } = await threadAccess(config, context, thread)
  requireView(access)
  const limit = pageSize(input.limit, limits.commentsPerPage)
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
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
  const cursor = rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null
  const named = commentUsers(config, comments)
  const users = await lookupUsers(context, access.asPublic ? named : [...threadUsers(thread), ...named])
  return {
    thread: showThread(access, thread),
    comments: comments.map((comment) => showComment(config, access, comment, users)),
    cursor,
    users: access.asPublic ? {} : users,
    viewer: await viewerOf(context, access, thread)
  }
}

export async function countThreads(
  config: Config,
  context: Context
): Promise<Record<string, { open: number; total: number }>> {
  const input = context.input as { subjectType: string; subjectIds: string[]; status?: "open" | "resolved" | undefined }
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
    if (!actor && !allowed.includes(true)) {
      throw new CommentsError("UNAUTHENTICATED", "Sign in to see these comments.")
    }
  }
  const viewable = subjectIds.filter((_, index) => allowed[index])
  const allVisibilities = ["default", ...Object.keys(rules.visibility ?? {})]
  const visibleOn = async (subjectId: string) => {
    if (context.trusted) {
      return allVisibilities
    }
    return actor && !granted.has(subjectId) ? visibleTo(rules, { actor, subjectType, subjectId }) : ["default"]
  }
  const details = await Promise.all(
    viewable.map(async (subjectId) => ({
      subjectId,
      orgId: await orgOf(context.subjects, context, { subjectType, subjectId }),
      visible: new Set(await visibleOn(subjectId))
    }))
  )
  const counts: Record<string, { open: number; total: number }> = {}
  const bySubject = new Map(details.map((detail) => [detail.subjectId, detail]))
  for (const detail of details) {
    counts[detail.subjectId] = { open: 0, total: 0 }
  }
  if (viewable.length === 0) {
    return counts
  }
  const where: Where[] = [
    { field: "subjectType", value: subjectType },
    { field: "subjectId", operator: "in", value: viewable }
  ]
  if (input.status) {
    where.push({ field: "status", value: input.status })
  }
  const groups = await context.db.countGroups({
    model: threadModel,
    where,
    groupBy: ["orgId", "subjectId", "visibility", "status"]
  })
  for (const { group, count } of groups) {
    const detail = bySubject.get(String(group.subjectId))
    const tally = counts[String(group.subjectId)]
    if (detail && tally && group.orgId === detail.orgId && detail.visible.has(String(group.visibility))) {
      tally.total += count
      tally.open += group.status === "open" ? count : 0
    }
  }
  return counts
}

export async function suggestMentions(config: Config, context: Context): Promise<IdentityUser[]> {
  const input = context.input as { threadId?: string; subjectType?: string; subjectId?: string; query: string }
  let thread: CommentThread
  if (input.threadId !== undefined) {
    thread = await loadThread(context, input.threadId)
  } else {
    const subjectType = input.subjectType as string
    const subjectId = input.subjectId as string
    subjectOf(config.subjects, subjectType)
    const now = context.now
    // Suggestions for a new thread are checked as if it were a default thread on the subject.
    thread = {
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
  }
  const { access } = await threadAccess(config, context, thread)
  requireView(access)
  // Suggestions list an organization's members, which is more than people outside it may see.
  forbid(!access.asPublic, "You can't mention people here.")
  forbid(access.comment, "You can't comment here.")
  return suggestUsers(mentionScope(config, context, thread), input.query, limits.suggestions)
}

/** Whether someone can see a thread, for other features' recipient checks, such as notifications. */
export async function canViewThread(config: Config, context: Context): Promise<boolean> {
  const input = context.input as { actor: Actor | null; thread?: CommentThread; threadId?: string }
  const thread =
    input.thread ??
    (await context.db.findOne<CommentThread>({
      model: threadModel,
      where: [{ field: "id", value: input.threadId ?? "" }]
    }))
  return thread ? canView(config.subjects, context.subjects, input.actor, thread) : false
}

/** An event a browser may see, from `toClientEvent`. */
export type ClientEvent =
  | {
      id: string
      type: "thread.created" | "comment.created" | "comment.edited" | "comment.deleted" | "comment.mentioned"
      thread: CommentThread
      comment: ShownComment
    }
  | {
      id: string
      type: "thread.updated" | "thread.resolved" | "thread.reopened" | "thread.anchorUpdated" | "thread.deleted"
      thread: CommentThread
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
      ? await lookupUsers(context, commentUsers(config, [data.comment]))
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
