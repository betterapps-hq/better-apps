import { checkMentions } from "@better-apps/mentions"
import type { Author, WriteOperation } from "better-apps"
import { accessTo, isDeclaredVisibility, missing, orgOf, requireView, subjectOf } from "./access.js"
import { authorIdOf, writerOf, wrote } from "./authors.js"
import {
  checkAnchor,
  checkContent,
  checkFields,
  checkMetadata,
  stableJson,
  withoutMentions,
  type CheckedAnchor,
  type CheckedContent
} from "./content.js"
import { CommentsError } from "./errors.js"
import { inputs } from "./inputs.js"
import type {
  CommentRules,
  CommentTarget,
  CreateThreadInput,
  EditCommentInput,
  ReplyInput,
  ThreadTarget,
  UpdateAnchorInput,
  UpdateThreadInput
} from "./options.js"
import {
  forbid,
  inputOf,
  loadComment,
  loadThread,
  mentionScope,
  runHook,
  threadAccess,
  type Config,
  type Context
} from "./runtime.js"
import { commentModel, threadModel, type Comment, type CommentThread } from "./schema.js"
import { showThread, showWritten } from "./shown.js"
import { ulid } from "./ulid.js"

const taken = () => new CommentsError("INVALID_INPUT", "That id can't be used.")

function sameContent(comment: Comment, content: CheckedContent): boolean {
  return comment.format === content.format && stableJson(comment.body) === stableJson(content.body)
}

function eventData(thread: CommentThread) {
  return { subjectType: thread.subjectType, subjectId: thread.subjectId, orgId: thread.orgId, thread }
}

/** The ids of a thread's comments, for `thread.deleted`. */
async function commentIdsOf(context: Context, threadId: string): Promise<string[]> {
  const rows = await context.db.findMany<Comment>({
    model: commentModel,
    where: [{ field: "threadId", value: threadId }],
    select: ["id"]
  })
  return rows.map((row) => row.id)
}

function emitMentions(
  context: Context,
  thread: CommentThread,
  comment: Comment,
  userIds: readonly string[],
  author: Author
): void {
  for (const userId of userIds) {
    context.emit("comment.mentioned", { ...eventData(thread), comment, userId }, { author })
  }
}

/** Refuses a write whose caller can't see the thread, then says what they may do, and who the write belongs to. */
async function writeAccess(
  config: Config,
  context: Context,
  thread: CommentThread,
  what: "thread" | "comment" = "thread"
) {
  const { rules, access } = await threadAccess(config, context, thread)
  requireView(access, what)
  const author = await writerOf(context, access, thread)
  return { rules, access, author, hookArgs: { actor: context.actor, author, request: context.request, thread } }
}

/** A body as it's stored for its writer. Someone who sees comments as the public does can't mention anyone. */
async function writableContent(config: Config, asPublic: boolean, format: string | undefined, body: unknown) {
  const content = await checkContent(config.formats, format, body)
  return asPublic ? withoutMentions(config.formats, content) : content
}

function requireFields(declared: Config["threadFields"], values: Record<string, unknown>): void {
  for (const [name, field] of Object.entries(declared)) {
    if (field.required !== false && field.defaultValue === undefined && values[name] === undefined) {
      throw new CommentsError("INVALID_INPUT", `The "${name}" field is required.`)
    }
  }
}

function commentRow(
  id: string,
  thread: CommentThread,
  author: Author,
  content: CheckedContent,
  createdAt: Date,
  fields: Record<string, unknown>
): Comment {
  return {
    id,
    threadId: thread.id,
    orgId: thread.orgId,
    authorType: author.type,
    authorId: authorIdOf(author),
    authorName: author.type === "user" ? null : author.name,
    format: content.format,
    body: content.body,
    bodyText: content.bodyText,
    createdAt,
    editedAt: null,
    deletedAt: null,
    metadata: null,
    ...fields
  }
}

/** Whether an author started a thread. */
function started(author: Author, thread: CommentThread): boolean {
  return thread.createdByType === author.type && thread.createdBy === authorIdOf(author)
}

/** Metadata from a write, checked: server code writes any, clients only what the subject type's schema allows. */
async function writableMetadata(context: Context, rules: CommentRules, metadata: Record<string, unknown> | null) {
  forbid(context.source === "api" || rules.metadata !== undefined, "Only server code can write this metadata.")
  return checkMetadata(context.source === "api" ? undefined : rules.metadata, metadata)
}

export async function createThread(config: Config, context: Context) {
  const original = inputOf<CreateThreadInput>(context)
  const { subjectType, subjectId } = original
  const rules = subjectOf(config.subjects, subjectType)
  const ref = { subjectType, subjectId }
  const orgId = await orgOf(context.subjects, context, ref)
  const requireAccess = async (visibility: string) => {
    if (!isDeclaredVisibility(rules, visibility)) {
      throw new CommentsError("INVALID_INPUT", `The "${subjectType}" subject type has no "${visibility}" visibility.`)
    }
    const allowed = await accessTo(rules, context.subjects, context, ref, visibility)
    requireView(allowed)
    const writer = await writerOf(context, allowed, ref)
    forbid(allowed.comment, "You can't comment here.")
    return { access: allowed, author: writer }
  }
  let { access, author } = await requireAccess(original.visibility ?? "default")
  const changed = await runHook(
    config.hooks.createThread,
    { actor: context.actor, author, request: context.request, thread: null, input: original },
    inputs.createThread
  )
  const input = { ...changed, subjectType, subjectId }
  const visibility = input.visibility ?? "default"
  if (visibility !== (original.visibility ?? "default")) {
    ;({ access, author } = await requireAccess(visibility))
  }
  const fields = checkFields(config.threadFields, input.additionalFields)
  requireFields(config.threadFields, fields)
  const commentFields = checkFields(config.commentFields, input.comment.additionalFields)
  requireFields(config.commentFields, commentFields)
  const metadata =
    input.metadata === null || input.metadata === undefined
      ? null
      : await writableMetadata(context, rules, input.metadata)
  const anchor = await checkAnchor(config.anchors, input.anchor)
  const content = await writableContent(config, access.asPublic, input.comment.format, input.comment.body)
  const authorId = authorIdOf(author)
  const id = input.id ?? ulid(context.now.getTime())
  const commentId = input.comment.id ?? ulid(context.now.getTime())

  const result = async (thread: CommentThread, comment: Comment, dropped: readonly string[]) => ({
    thread: showThread(access, thread),
    comment: await showWritten(config, context, access, comment),
    // The list reveals who can see the subject, so only moderators get it.
    droppedMentions: access.moderate ? dropped : []
  })
  // A retry with the same ids returns what the first attempt wrote.
  const replay = async () => {
    const existing = await context.db.findOne<CommentThread>({
      model: threadModel,
      where: [{ field: "id", value: id }]
    })
    if (!existing) {
      return null
    }
    if (!started(author, existing) || existing.subjectType !== subjectType || existing.subjectId !== subjectId) {
      throw taken()
    }
    const [first] = await context.db.findMany<Comment>({
      model: commentModel,
      where: [{ field: "threadId", value: id }],
      sortBy: [
        { field: "createdAt", direction: "asc" },
        { field: "id", direction: "asc" }
      ],
      limit: 1
    })
    if (first && first.id === commentId && wrote(author, first) && sameContent(first, content)) {
      return result(existing, first, [])
    }
    throw new CommentsError("CONFLICT", "You already used that id for a different thread.")
  }
  if (input.id !== undefined) {
    const replayed = await replay()
    if (replayed) {
      return replayed
    }
  }
  if (
    input.comment.id !== undefined &&
    (await context.db.findOne({ model: commentModel, where: [{ field: "id", value: commentId }] }))
  ) {
    throw taken()
  }

  const now = context.now
  const thread: CommentThread = {
    id,
    orgId,
    subjectType,
    subjectId,
    visibility,
    ...anchor,
    status: "open",
    resolvedAt: null,
    resolvedBy: null,
    resolvedByType: null,
    createdBy: authorId,
    createdByType: author.type,
    createdAt: now,
    lastActivityAt: now,
    commentCount: 1,
    metadata,
    ...fields
  }
  const comment = commentRow(commentId, thread, author, content, now, commentFields)
  const mentions = await checkMentions(mentionScope(config, context, thread), content.mentions, authorId)
  context.emit("thread.created", { ...eventData(thread), comment }, { author })
  context.emit("comment.created", { ...eventData(thread), comment }, { author })
  emitMentions(context, thread, comment, mentions.allowed, author)
  try {
    const [createdThread, createdComment] = await context.db.batch([
      { type: "create", model: threadModel, data: thread },
      { type: "create", model: commentModel, data: comment }
    ])
    return await result(
      createdThread as unknown as CommentThread,
      createdComment as unknown as Comment,
      mentions.dropped
    )
  } catch (error) {
    const replayed = input.id === undefined ? null : await replay()
    if (replayed) {
      return replayed
    }
    throw error
  }
}

export async function reply(config: Config, context: Context) {
  const original = inputOf<ReplyInput>(context)
  const thread = await loadThread(context, original.threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread)
  forbid(access.comment, "You can't reply here.")
  const input = {
    ...(await runHook(config.hooks.reply, { ...hookArgs, input: original }, inputs.reply)),
    threadId: thread.id
  }
  const reopens = thread.status === "resolved"
  if (reopens) {
    await runHook(config.hooks.reopenThread, { ...hookArgs, input: { threadId: thread.id } }, inputs.thread)
  }
  const fields = checkFields(config.commentFields, input.additionalFields)
  requireFields(config.commentFields, fields)
  const content = await writableContent(config, access.asPublic, input.format, input.body)
  const authorId = authorIdOf(author)
  const id = input.id ?? ulid(context.now.getTime())

  const result = async (changed: CommentThread, comment: Comment, dropped: readonly string[]) => ({
    thread: showThread(access, changed),
    comment: await showWritten(config, context, access, comment),
    droppedMentions: access.moderate ? dropped : []
  })
  const replay = async () => {
    const existing = await context.db.findOne<Comment>({ model: commentModel, where: [{ field: "id", value: id }] })
    if (!existing) {
      return null
    }
    if (existing.threadId !== thread.id || !wrote(author, existing)) {
      throw taken()
    }
    if (!sameContent(existing, content)) {
      throw new CommentsError("CONFLICT", "You already used that id for a different comment.")
    }
    return result(await loadThread(context, thread.id), existing, [])
  }
  if (input.id !== undefined) {
    const replayed = await replay()
    if (replayed) {
      return replayed
    }
  }

  const now = context.now
  const lastActivityAt = now > thread.lastActivityAt ? now : thread.lastActivityAt
  const reopened = reopens ? { status: "open" as const, resolvedAt: null, resolvedBy: null, resolvedByType: null } : {}
  const updated: CommentThread = { ...thread, ...reopened, commentCount: thread.commentCount + 1, lastActivityAt }
  const comment = commentRow(id, thread, author, content, now, fields)
  const mentions = await checkMentions(mentionScope(config, context, thread), content.mentions, authorId)
  context.emit("comment.created", { ...eventData(updated), comment }, { author })
  emitMentions(context, updated, comment, mentions.allowed, author)
  if (reopens) {
    context.emit("thread.reopened", eventData(updated), { author })
  }
  let written: unknown[]
  try {
    written = await context.db.batch([
      {
        type: "incrementOne",
        model: threadModel,
        where: [{ field: "id", value: thread.id }],
        increment: { commentCount: 1 },
        set: { lastActivityAt, ...reopened }
      },
      { type: "create", model: commentModel, data: comment }
    ])
  } catch (error) {
    const replayed = input.id === undefined ? null : await replay()
    if (replayed) {
      return replayed
    }
    // A thread deleted since it was read fails the comment's foreign key, and the batch rolls back.
    await loadThread(context, thread.id)
    throw error
  }
  const [counted, created] = written
  if (!counted) {
    // Without enforced foreign keys, the batch wrote a comment in a thread that's gone. It goes again.
    await context.db.deleteMany({ model: commentModel, where: [{ field: "id", value: id }] })
    throw missing("thread")
  }
  return result(counted as CommentThread, created as Comment, mentions.dropped)
}

const deletedAlready = () => new CommentsError("CONFLICT", "A deleted comment can't be edited.")

export async function editComment(config: Config, context: Context) {
  const original = inputOf<EditCommentInput>(context)
  const comment = await loadComment(context, original.commentId)
  const thread = await loadThread(context, comment.threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread, "comment")
  forbid(context.trusted || (wrote(author, comment) && access.comment), "Only the author can edit this comment.")
  if (comment.deletedAt || comment.body === null) {
    throw deletedAlready()
  }
  // The hook sees the format the comment will have, also when the edit leaves it out.
  const asked = { ...original, format: original.format ?? comment.format }
  const { body, format = comment.format } = await runHook(
    config.hooks.editComment,
    { ...hookArgs, input: asked },
    inputs.editComment
  )
  const content = await writableContent(config, access.asPublic, format, body)
  if (sameContent(comment, content)) {
    return { comment: await showWritten(config, context, access, comment), droppedMentions: [] as string[] }
  }
  const previous = await checkContent(config.formats, comment.format, comment.body).catch(() => null)
  const added = content.mentions.filter((id) => !previous?.mentions.includes(id))
  const mentions = await checkMentions(mentionScope(config, context, thread), added, comment.authorId)
  const edited: Comment = {
    ...comment,
    format: content.format,
    body: content.body,
    bodyText: content.bodyText,
    editedAt: context.now
  }
  // Someone can delete the comment while the hook and the mentions are checked, and what it said mustn't come back. The
  // edit and its events are saved together, so this looks again before it announces anything.
  const latest = await loadComment(context, comment.id)
  if (latest.deletedAt) {
    throw deletedAlready()
  }
  context.emit(
    "comment.edited",
    { ...eventData(thread), comment: edited, previousFormat: comment.format, previousBody: comment.body },
    { author }
  )
  emitMentions(context, thread, edited, mentions.allowed, author)
  // A delete can still get in between. The comment stays deleted then, also for a browser that hears of the edit last.
  const [updated] = await context.db.batch([
    {
      type: "update",
      model: commentModel,
      where: [
        { field: "id", value: comment.id },
        { field: "deletedAt", value: null }
      ],
      update: { format: edited.format, body: edited.body, bodyText: edited.bodyText, editedAt: edited.editedAt }
    }
  ])
  if (!updated) {
    await loadComment(context, comment.id)
    throw deletedAlready()
  }
  return {
    comment: await showWritten(config, context, access, updated as unknown as Comment),
    droppedMentions: access.moderate ? mentions.dropped : []
  }
}

export async function deleteComment(config: Config, context: Context) {
  const original = inputOf<CommentTarget>(context)
  const comment = await loadComment(context, original.commentId)
  const thread = await loadThread(context, comment.threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread, "comment")
  forbid(access.moderate || (wrote(author, comment) && access.comment), "You can't delete this comment.")
  if (comment.deletedAt) {
    return { comment: await showWritten(config, context, access, comment), threadDeleted: false }
  }
  await runHook(config.hooks.deleteComment, { ...hookArgs, input: original }, inputs.comment)
  const deleted: Comment = { ...comment, body: null, bodyText: "", deletedAt: context.now }
  const remaining: CommentThread = { ...thread, commentCount: thread.commentCount - 1 }
  context.emit(
    "comment.deleted",
    { ...eventData(remaining), comment: deleted, previousBody: comment.body, previousText: comment.bodyText },
    { author }
  )
  // Two deletes of the same comment can overlap, and only the first may take one off the count. Emptying the comment
  // holds its row, so the second waits here until the first is done, and then finds it deleted.
  const undeleted = [
    { field: "id", value: comment.id },
    { field: "deletedAt", value: null }
  ]
  const operations: WriteOperation[] = [
    { type: "update", model: commentModel, where: undeleted, update: { body: null, bodyText: "" } },
    {
      type: "incrementOne",
      model: threadModel,
      where: [
        { field: "id", value: thread.id },
        { from: commentModel, field: "threadId", matches: undeleted }
      ],
      increment: { commentCount: -1 }
    },
    { type: "update", model: commentModel, where: undeleted, update: { deletedAt: deleted.deletedAt } }
  ]
  const last = thread.commentCount <= 1
  const commentIds = last ? await commentIdsOf(context, thread.id) : []
  if (last) {
    // The thread goes with its last comment, but only while its count is zero inside the batch, so a reply that lands
    // first keeps it.
    operations.push(
      {
        type: "deleteMany",
        model: commentModel,
        where: [
          { field: "threadId", value: thread.id },
          { field: "deletedAt", operator: "ne", value: null }
        ]
      },
      {
        type: "deleteMany",
        model: threadModel,
        where: [
          { field: "id", value: thread.id },
          { field: "commentCount", value: 0 }
        ]
      }
    )
  }
  const results = await context.db.batch(operations)
  const threadDeleted = last && results[4] === 1
  if (threadDeleted) {
    // Emitted only once the thread is really gone, so a reply that won the race never sees its thread reported deleted.
    context.emit("thread.deleted", { ...eventData(remaining), commentIds }, { author })
  }
  return { comment: await showWritten(config, context, access, deleted), threadDeleted }
}

/** A thread as a write left it, or a refusal when someone deleted it meanwhile. */
function stillThere(updated: unknown): CommentThread {
  if (!updated) {
    throw missing("thread")
  }
  return updated as CommentThread
}

async function changeStatus(config: Config, context: Context, status: "open" | "resolved") {
  const original = inputOf<ThreadTarget>(context)
  const thread = await loadThread(context, original.threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread)
  forbid(access.comment, status === "resolved" ? "You can't resolve this thread." : "You can't reopen this thread.")
  if (thread.status === status) {
    return { thread: showThread(access, thread) }
  }
  const hook = status === "resolved" ? config.hooks.resolveThread : config.hooks.reopenThread
  await runHook(hook, { ...hookArgs, input: original }, inputs.thread)
  const change =
    status === "resolved"
      ? { status, resolvedAt: context.now, resolvedBy: authorIdOf(author), resolvedByType: author.type }
      : { status, resolvedAt: null, resolvedBy: null, resolvedByType: null }
  const changed: CommentThread = { ...thread, ...change }
  context.emit(status === "resolved" ? "thread.resolved" : "thread.reopened", eventData(changed), { author })
  const [updated] = await context.db.batch([
    { type: "update", model: threadModel, where: [{ field: "id", value: thread.id }], update: change }
  ])
  return { thread: showThread(access, stillThere(updated)) }
}

export const resolveThread = (config: Config, context: Context) => changeStatus(config, context, "resolved")
export const reopenThread = (config: Config, context: Context) => changeStatus(config, context, "open")

export async function updateThread(config: Config, context: Context) {
  const original = inputOf<UpdateThreadInput>(context)
  const thread = await loadThread(context, original.threadId)
  const { rules, access, author, hookArgs } = await writeAccess(config, context, thread)
  forbid(access.moderate || (started(author, thread) && access.comment), "You can't change this thread.")
  // They're never shown it, so they'd wipe what others stored there without knowing.
  forbid(!access.asPublic || original.metadata === undefined, "You can't change this thread's metadata.")
  const input = {
    ...(await runHook(config.hooks.updateThread, { ...hookArgs, input: original }, inputs.updateThread)),
    threadId: thread.id
  }
  const change: Record<string, unknown> = checkFields(config.threadFields, input.additionalFields)
  if (input.metadata !== undefined) {
    change.metadata = input.metadata === null ? null : await writableMetadata(context, rules, input.metadata)
  }
  if (input.visibility !== undefined && input.visibility !== thread.visibility) {
    forbid(access.moderate, "Only moderators can change who sees a thread.")
    if (!isDeclaredVisibility(rules, input.visibility)) {
      throw new CommentsError(
        "INVALID_INPUT",
        `The "${thread.subjectType}" subject type has no "${input.visibility}" visibility.`
      )
    }
    change.visibility = input.visibility
  }
  const changes = Object.keys(change).filter(
    (key) => stableJson(change[key]) !== stableJson((thread as unknown as Record<string, unknown>)[key])
  )
  if (changes.length === 0) {
    return { thread: showThread(access, thread) }
  }
  const update = Object.fromEntries(changes.map((key) => [key, change[key]]))
  const previous = Object.fromEntries(changes.map((key) => [key, (thread as unknown as Record<string, unknown>)[key]]))
  const changed = { ...thread, ...update } as CommentThread
  context.emit("thread.updated", { ...eventData(changed), previous }, { author })
  const [updated] = await context.db.batch([
    { type: "update", model: threadModel, where: [{ field: "id", value: thread.id }], update }
  ])
  return { thread: showThread(access, stillThere(updated)) }
}

/** A thread whose anchor the caller may change, with what a write to it needs. */
async function movableThread(config: Config, context: Context, threadId: string) {
  const thread = await loadThread(context, threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread)
  forbid(access.moderate || (started(author, thread) && access.comment), "You can't move this thread.")
  return { thread, access, author, hookArgs }
}

/** Saves where a thread is on its record. The spot it already has isn't written again, and nobody hears about it. */
async function moveThread(
  context: Context,
  { thread, access, author }: Awaited<ReturnType<typeof movableThread>>,
  anchor: CheckedAnchor
) {
  const { anchorKind, anchor: value, anchorVersion } = thread
  if (stableJson({ anchorKind, anchor: value, anchorVersion }) === stableJson(anchor)) {
    return { thread: showThread(access, thread) }
  }
  const previousAnchor = anchorKind === null ? null : { kind: anchorKind, value, version: anchorVersion }
  const changed: CommentThread = { ...thread, ...anchor }
  context.emit("thread.anchorUpdated", { ...eventData(changed), previousAnchor }, { author })
  const [updated] = await context.db.batch([
    { type: "update", model: threadModel, where: [{ field: "id", value: thread.id }], update: { ...anchor } }
  ])
  return { thread: showThread(access, stillThere(updated)) }
}

export async function updateAnchor(config: Config, context: Context) {
  const original = inputOf<UpdateAnchorInput>(context)
  const movable = await movableThread(config, context, original.threadId)
  const { anchor } = await runHook(
    config.hooks.updateAnchor,
    { ...movable.hookArgs, input: original },
    inputs.updateAnchor
  )
  return moveThread(context, movable, await checkAnchor(config.anchors, anchor))
}

export async function removeAnchor(config: Config, context: Context) {
  const original = inputOf<ThreadTarget>(context)
  const movable = await movableThread(config, context, original.threadId)
  if (movable.thread.anchorKind === null) {
    return { thread: showThread(movable.access, movable.thread) }
  }
  await runHook(config.hooks.removeAnchor, { ...movable.hookArgs, input: original }, inputs.thread)
  return moveThread(context, movable, await checkAnchor(config.anchors, null))
}

export async function deleteThread(config: Config, context: Context): Promise<void> {
  const original = inputOf<ThreadTarget>(context)
  const thread = await loadThread(context, original.threadId)
  const { access, author, hookArgs } = await writeAccess(config, context, thread)
  forbid(access.moderate, "Only moderators can delete a thread.")
  await runHook(config.hooks.deleteThread, { ...hookArgs, input: original }, inputs.thread)
  const commentIds = await commentIdsOf(context, thread.id)
  context.emit("thread.deleted", { ...eventData(thread), commentIds }, { author })
  const [, removed] = await context.db.batch([
    { type: "deleteMany", model: commentModel, where: [{ field: "threadId", value: thread.id }] },
    { type: "deleteMany", model: threadModel, where: [{ field: "id", value: thread.id }] }
  ])
  if (removed === 0) {
    throw missing("thread")
  }
}
