import type { AnchorKind } from "@better-apps/anchors"
import { setupFeature, type Actor, type BetterAppsEvent, type UserProfile, type StandardSchemaV1 } from "better-apps"
import { commentEvents } from "./events.js"
import { textFormat, type BodyFormat } from "./formats.js"
import { commentsHttp } from "./http.js"
import { inputs } from "./inputs.js"
import type {
  CommentTarget,
  CommentsOptions,
  CountThreadsInput,
  CreateThreadInput,
  EditCommentInput,
  ListCommentsInput,
  ListThreadsInput,
  ReplyInput,
  ShownAuthor,
  SuggestMentionsForNewThreadInput,
  SuggestMentionsInput,
  ThreadTarget,
  TypesOf,
  UpdateAnchorInput,
  UpdateThreadInput
} from "./options.js"
import {
  canViewThread,
  countThreads,
  getComment,
  getThread,
  listComments,
  listThreads,
  suggestMentions,
  suggestMentionsForNewThread,
  toClientEvent,
  toClientEvents,
  type ClientEvent,
  type CommentPage,
  type CommentWithUsers,
  type LiveViewer,
  type ThreadCounts,
  type ThreadPage,
  type ThreadWithComments
} from "./reads.js"
import type { Config, Context } from "./runtime.js"
import { commentModel, commentsSchema, threadModel } from "./schema.js"
import type { ShownComment, ShownThread } from "./shown.js"
import { commentGrants, commentSubjects } from "./subjects.js"
import { moveSubject, recountThreads, removePerson, removeSubject, removeUser, type UpkeepStep } from "./upkeep.js"
import {
  createThread,
  deleteComment,
  deleteThread,
  editComment,
  removeAnchor,
  reopenThread,
  reply,
  resolveThread,
  updateAnchor,
  updateThread
} from "./writes.js"

const { defineAction, defineFeature } = setupFeature({ events: commentEvents })

/** What `createThread` and `reply` return. */
export interface WriteResult<Thread = ShownThread, Message = ShownComment> {
  thread: Thread
  /** The comment that was written. */
  comment: Message
  /** The ids of users it mentions who aren't told, because they can't see the thread. Empty for all but moderators. */
  droppedMentions: string[]
}

/** What `editComment` returns. */
export interface EditResult<Message = ShownComment> {
  comment: Message
  /** The ids of users it now mentions who aren't told, because they can't see the thread. Empty for all but moderators. */
  droppedMentions: string[]
}

/** What `deleteComment` returns. */
export interface DeleteResult<Message = ShownComment> {
  /** The comment, without what it said. */
  comment: Message
  /** Whether it was the thread's last comment, so the thread is gone too. */
  threadDeleted: boolean
}

const reserved = new Set([
  ...Object.keys(commentsSchema()[threadModel]?.fields ?? {}),
  ...Object.keys(commentsSchema()[commentModel]?.fields ?? {}),
  "id"
])

function resolve(options: CommentsOptions): Config {
  if (Object.keys(options.subjects).length === 0) {
    throw new Error("Comments need at least one subject type.")
  }
  const formats = new Map<string, BodyFormat>([[textFormat.name, textFormat as BodyFormat]])
  for (const format of options.formats ?? []) {
    if (formats.has(format.name)) {
      throw new Error(`The "${format.name}" body format is registered twice.`)
    }
    formats.set(format.name, format)
  }
  const anchors = new Map<string, AnchorKind>()
  for (const anchor of options.anchors ?? []) {
    if (anchors.has(anchor.kind)) {
      throw new Error(`The "${anchor.kind}" anchor kind is registered twice.`)
    }
    anchors.set(anchor.kind, anchor)
  }
  const threadFields = options.additionalFields?.thread ?? {}
  const commentFields = options.additionalFields?.comment ?? {}
  for (const name of [...Object.keys(threadFields), ...Object.keys(commentFields)]) {
    if (reserved.has(name)) {
      throw new Error(`"${name}" is a comments field, so it can't be an additional field.`)
    }
  }
  return {
    subjects: options.subjects,
    anchors,
    formats,
    hooks: options.hooks?.before ?? {},
    threadFields,
    commentFields
  }
}

const unchecked = <Input>(): StandardSchemaV1<Input, Input> => ({
  "~standard": { version: 1, vendor: "better-apps", validate: (value) => ({ value: value as Input }) }
})

/**
 * Comment threads on records the app owns, optionally pinned to a spot inside them. Set up at least one of the app's
 * subject types; anchor kinds, body formats, before hooks and additional fields are optional. Threads and comments are
 * subject types too, `comments.thread` and `comments.comment`, so other features can attach to them.
 */
export function comments<const Options extends CommentsOptions>(options: Options) {
  type Types = TypesOf<Options>
  type Thread = ShownThread<Types["threadFields"]>
  type Message = ShownComment<Types["commentFields"]>
  type Kind = Types["anchor"]["kind"]
  const config = resolve(options)
  // `serverOnly` keeps its literal type, so the browser client leaves server-only actions out.
  const action = <Input, Output, ServerOnly extends boolean = false>(
    schema: StandardSchemaV1 | null,
    run: (config: Config, context: Context) => Promise<unknown>,
    serverOnly?: ServerOnly
  ) =>
    defineAction<StandardSchemaV1<Input, Input>, Output, ServerOnly>({
      input: (schema ?? unchecked<Input>()) as StandardSchemaV1<Input, Input>,
      serverOnly,
      handler: async (context) => (await run(config, context)) as Output
    })
  const serverAction = <Input, Output>(
    schema: StandardSchemaV1 | null,
    run: (config: Config, context: Context) => Promise<unknown>
  ) => action<Input, Output, true>(schema, run, true)

  return defineFeature({
    id: "comments",
    schema: commentsSchema(options.additionalFields),
    subjects: commentSubjects(config),
    grants: commentGrants(config),
    usesSubjects: Object.keys(options.subjects),
    options,
    http: commentsHttp,
    actions: {
      /**
       * Lists the comment threads on a record, the ones with the latest activity first.
       *
       * They come without their comments, which `getThread` and `listComments` read.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no comments on this `subjectType`, a column in `additionalFields` can't be
       * filtered by, a value doesn't fit its column, or the `cursor` isn't valid or is from another `sort`.
       */
      listThreads: action<ListThreadsInput<Types["subjectType"], Kind>, ThreadPage<Thread>>(
        inputs.listThreads,
        listThreads
      ),
      /**
       * Starts a thread on a record with its first comment.
       *
       * To try again safely, send an `id` for the thread and one for its comment. The same ones, with the same body,
       * answer with the thread that was already made.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN The caller can't comment here, can't mention people, or can't send `metadata`.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it, or can't see threads with this
       * `visibility`.
       * @throws CONFLICT The caller already used the `id` for another thread, or is no longer the author their page
       * showed, which `Shown-Author` says.
       * @throws INVALID_INPUT The app has no such `subjectType`, `visibility`, `format` or kind of anchor, something
       * doesn't fit what the app set up, or an `id` can't be used. Or the comment is over 16 KB, it mentions more than
       * 20 people, or the anchor, the `metadata` or a column's value is over 4 KB.
       * @throws RATE_LIMITED The app limits how often people write, and this is over it.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      createThread: action<CreateThreadInput<Types> & ShownAuthor, WriteResult<Thread, Message>>(
        inputs.createThread,
        createThread
      ),
      /**
       * Reads a thread with the first page of its comments, the oldest first.
       *
       * `listComments` reads the next page from the `cursor`.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       */
      getThread: action<ThreadTarget, ThreadWithComments<Thread, Message>>(inputs.thread, getThread),
      /**
       * Changes a thread's `metadata`, who can see it, or the columns the app added.
       *
       * What's left out stays as it is, and values it already has change nothing.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only whoever started the thread and moderators can change it, only moderators can change who
       * sees it, and the caller may not be able to send `metadata`.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws INVALID_INPUT The app has no such `visibility`, something doesn't fit what the app set up, or the
       * `metadata` or a column's value is over 4 KB.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      updateThread: action<UpdateThreadInput<Types> & ShownAuthor, { thread: Thread }>(
        inputs.updateThread,
        updateThread
      ),
      /**
       * Deletes a thread with all its comments.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only moderators can delete a thread.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      deleteThread: action<ThreadTarget & ShownAuthor, void>(inputs.threadWrite, deleteThread),
      /**
       * Pins a thread to a spot on its record.
       *
       * It takes the place of the spot the thread had. The same one again changes nothing.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only whoever started the thread and moderators can move it.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws INVALID_INPUT The app has no such kind of anchor, its `value` doesn't fit the kind, or it's over 4 KB.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      updateAnchor: action<UpdateAnchorInput<Types> & ShownAuthor, { thread: Thread }>(
        inputs.updateAnchor,
        updateAnchor
      ),
      /**
       * Takes a thread off its spot, so it's on the whole record. One without a spot stays as it is.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only whoever started the thread and moderators can move it.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      removeAnchor: action<ThreadTarget & ShownAuthor, { thread: Thread }>(inputs.threadWrite, removeAnchor),
      /**
       * Resolves a thread. One that's already resolved stays as it is.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN The caller can't comment here.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      resolveThread: action<ThreadTarget & ShownAuthor, { thread: Thread }>(inputs.threadWrite, resolveThread),
      /**
       * Opens a resolved thread again. One that's open stays as it is.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN The caller can't comment here.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      reopenThread: action<ThreadTarget & ShownAuthor, { thread: Thread }>(inputs.threadWrite, reopenThread),
      /**
       * Lists a thread's comments, the oldest first.
       *
       * Deleted ones are in it, without what they said.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The `cursor` isn't valid.
       */
      listComments: action<ListCommentsInput, CommentPage<Message>>(inputs.listComments, listComments),
      /**
       * Adds a comment to a thread. A reply to a resolved thread opens it again.
       *
       * To try again safely, send an `id`. The same one, with the same body, answers with the comment that was already
       * made.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN The caller can't comment here, or can't mention people.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller already used the `id` for another comment, or is no longer the author their page
       * showed, which `Shown-Author` says.
       * @throws INVALID_INPUT The app has no such `format`, something doesn't fit what the app set up, or the `id`
       * can't be used. Or the comment is over 16 KB, it mentions more than 20 people, or a column's value is over 4 KB.
       * @throws RATE_LIMITED The app limits how often people write, and this is over it.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      reply: action<ReplyInput<Types> & ShownAuthor, WriteResult<Thread, Message>>(inputs.reply, reply),
      /**
       * Reads one comment.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The comment doesn't exist, or the caller can't see it.
       */
      getComment: action<CommentTarget, CommentWithUsers<Message>>(inputs.comment, getComment),
      /**
       * Changes what a comment says.
       *
       * Without a `format`, the comment keeps the one it has. Only people it didn't mention before are told.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only the comment's author can edit it, while they can comment here. Or the caller can't
       * mention people.
       * @throws NOT_FOUND The comment doesn't exist, or the caller can't see it.
       * @throws CONFLICT The comment was deleted, or the caller is no longer the author their page showed, which
       * `Shown-Author` says.
       * @throws INVALID_INPUT The app has no such `format`, or the `body` doesn't fit it, is over 16 KB, or mentions
       * more than 20 people.
       * @throws RATE_LIMITED The app limits how often people write, and this is over it.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      editComment: action<EditCommentInput<Types> & ShownAuthor, EditResult<Message>>(inputs.editComment, editComment),
      /**
       * Deletes a comment.
       *
       * It stays in its thread without what it said, and the thread goes with its last comment. One that's already
       * deleted stays as it is.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't comment here or didn't say who they are.
       * @throws FORBIDDEN Only the comment's author and moderators can delete it.
       * @throws NOT_FOUND The comment doesn't exist, or the caller can't see it.
       * @throws CONFLICT The caller is no longer the author their page showed, which `Shown-Author` says.
       * @throws REJECTED_BY_HOOK The app refused it.
       */
      deleteComment: action<CommentTarget & ShownAuthor, DeleteResult<Message>>(inputs.commentWrite, deleteComment),
      /**
       * Counts the threads on each of several records.
       *
       * Only threads the caller can see count. Signed-out callers get an answer too, with `null` for each record they
       * can't see.
       *
       * @throws INVALID_INPUT The app has no comments on this `subjectType`.
       */
      countThreads: action<
        CountThreadsInput<Types["subjectType"]>,
        {
          /** The counts by the record's id. `null` for a record that doesn't exist, or that the caller can't see. */
          counts: Record<string, ThreadCounts | null>
        }
      >(inputs.countThreads, countThreads),
      /**
       * Lists up to 10 people to mention in a thread, whose name or email matches what's typed so far.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws FORBIDDEN The caller can't comment here, or can't mention people.
       * @throws NOT_FOUND The thread doesn't exist, or the caller can't see it.
       */
      suggestMentions: action<SuggestMentionsInput, { users: UserProfile[] }>(inputs.suggestMentions, suggestMentions),
      /**
       * Lists up to 10 people to mention in a new thread on a record, whose name or email matches what's typed so far.
       *
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws FORBIDDEN The caller can't comment here, or can't mention people.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no comments on this `subjectType`.
       */
      suggestMentionsForNewThread: action<
        SuggestMentionsForNewThreadInput<Types["subjectType"]>,
        { users: UserProfile[] }
      >(inputs.suggestMentionsForNewThread, suggestMentionsForNewThread),
      removeSubject: serverAction<{ subjectType: Types["subjectType"]; subjectId: string }, UpkeepStep>(
        inputs.removeSubject,
        removeSubject
      ),
      moveSubject: serverAction<
        { subjectType: Types["subjectType"]; subjectId: string; toOrgId: string | null },
        UpkeepStep
      >(inputs.moveSubject, moveSubject),
      removeUser: serverAction<{ userId: string }, UpkeepStep>(inputs.removeUser, removeUser),
      removePerson: serverAction<{ id: string; orgId?: string | null | undefined }, UpkeepStep>(
        inputs.removePerson,
        removePerson
      ),
      recountThreads: serverAction<
        { threadIds: readonly string[] } | { subjectType: Types["subjectType"]; subjectId: string; cursor?: string },
        UpkeepStep & { cursor: string | null }
      >(inputs.recountThreads, recountThreads),
      canViewThread: serverAction<
        { actor: Actor | null; threadId: string } | { actor: Actor | null; thread: ShownThread },
        boolean
      >(null, canViewThread),
      toClientEvent: serverAction<
        { event: BetterAppsEvent; viewer: Actor | null; request?: Request | null | undefined },
        ClientEvent | null
      >(null, toClientEvent),
      toClientEvents: serverAction<{ event: BetterAppsEvent; viewers: readonly LiveViewer[] }, (ClientEvent | null)[]>(
        null,
        toClientEvents
      )
    }
  })
}

/** The comments feature as `comments()` returns it. */
export type CommentsFeature<Options extends CommentsOptions = CommentsOptions> = ReturnType<typeof comments<Options>>
