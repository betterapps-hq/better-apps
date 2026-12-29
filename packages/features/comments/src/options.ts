import type { AnchorKind } from "@better-apps/anchors"
import type { Actor, Author, Share, StandardSchemaV1, SubjectArgs, SubjectRef } from "better-apps"
import type { BodyFormat } from "./formats.js"
import type { AdditionalFields, CommentThread, InferFields } from "./schema.js"

type Check<Args> = (args: Args) => boolean | Promise<boolean>

/** What `canCommentWhenShared` receives: one thing shared on a record, and who's visiting. */
export interface SharedArgs extends SubjectRef {
  /** What was shared, such as a link the visitor opened, with the app's own `metadata` on it. */
  share: Share
  /** The signed-in user, or `null` for a guest or a person the share was made for. */
  actor: Actor | null
}

/**
 * How comments work on one subject type, such as `invoice`. Who can see a subject, and so its threads, comes from the
 * app's subject type; these rules add who can comment, moderate and see restricted threads. Comments enforce them on
 * every action.
 */
export interface CommentRules {
  /** Whether the actor can create threads, reply, and resolve or reopen threads. */
  canComment: Check<SubjectArgs>
  /**
   * Whether something shared on a record, such as a link, lets its visitor do what `canComment` does: create threads,
   * reply, resolve and reopen threads, and change their own. Nobody, by default. It's asked when `canComment` doesn't
   * already allow it, once for each share, and one yes is enough. It only ever reaches default threads.
   */
  canCommentWhenShared?: Check<SharedArgs> | undefined
  /**
   * Whether the actor can delete any comment or thread, move any anchor and change a thread's visibility. Nobody, by
   * default. Only people acting in the subject's organization ever can.
   */
  canModerate?: Check<SubjectArgs> | undefined
  /**
   * Extra visibilities, such as `staff`, each with a check saying who can see threads in it. On a public subject, only
   * people acting in its organization ever can.
   */
  visibility?: Readonly<Record<string, Check<SubjectArgs>>> | undefined
  /**
   * A schema that lets clients write a thread's `metadata`. Without one, only server code writes it. People only a share
   * lets in can give it to a thread they start, but not change it later, since they aren't shown it.
   */
  metadata?: StandardSchemaV1<unknown, Record<string, unknown>> | undefined
  /** Whether a user can be mentioned in a thread. The default is whether they can view it. */
  canMention?: Check<{ actor: Actor; thread: CommentThread }> | undefined
}

/** What every before hook receives. */
export interface HookArgs<Input> {
  /** The signed-in user, or `null` for a visitor without an account and for server code that names an author. */
  actor: Actor | null
  /** Who the write belongs to: a user, a person a share was made for, a guest with the name they typed, or a bot. */
  author: Author
  /** The request that asked for it, such as to limit how fast an address writes. `null` when server code did without one. */
  request: Request | null
  /** The thread the action targets, or `null` for `createThread`. */
  thread: CommentThread | null
  input: Input
}

type Hook<Input> = (args: HookArgs<Input>) => Input | Promise<Input>

/**
 * Checks and changes before writes, keyed by action. A hook runs after the access check, so it only sees callers who
 * may act. It returns the input, changed or not, or throws. It can't change the subject or thread the action targets.
 */
export interface BeforeHooks<Types extends CommentsTypes = CommentsTypes> {
  createThread?: Hook<CreateThreadInput<Types>> | undefined
  reply?: Hook<ReplyInput<Types>> | undefined
  /** Its `format` is always there: the comment's own when the edit leaves it out. */
  editComment?: Hook<EditCommentInput<Types>> | undefined
  deleteComment?: Hook<CommentTarget> | undefined
  resolveThread?: Hook<ThreadTarget> | undefined
  /** Also runs when a reply reopens a resolved thread, so a rule on reopening can't be skipped by replying. */
  reopenThread?: Hook<ThreadTarget> | undefined
  updateThread?: Hook<UpdateThreadInput<Types>> | undefined
  updateAnchor?: Hook<UpdateAnchorInput<Types>> | undefined
  removeAnchor?: Hook<ThreadTarget> | undefined
  deleteThread?: Hook<ThreadTarget> | undefined
}

/** How comments are set up in an app. */
export interface CommentsOptions {
  /**
   * The subject types that can have comments, keyed by name, with who can comment on each. The app declares each one in
   * its own `subjects`, with who can see it. Register at least one.
   */
  subjects: Readonly<Record<string, CommentRules>>
  /** Anchor kinds threads may use. Without any, threads are always on the whole subject. */
  anchors?: readonly AnchorKind[] | undefined
  /** Body formats besides the built-in `text`. */
  formats?: readonly BodyFormat[] | undefined
  hooks?: { before?: BeforeHooks | undefined } | undefined
  additionalFields?: AdditionalFields | undefined
}

/** A spot on a record. */
export interface AnchorInput<Kind extends string = string, Value = unknown> {
  /** An anchor kind the app set up. */
  kind: Kind
  /** Where it is, as its kind describes it. At most 4 KB. */
  value: Value
  /** The version of the content it was made against, such as a deploy, commit or document revision. */
  version?: string | null | undefined
}

/** What a comment in plain text says. */
export interface TextInput {
  /** The format the body is in: `text`, the default, or one the app set up. */
  format?: "text" | undefined
  /** What it says, as its format describes it. `text` mentions someone with a token, `@[user:ID]`. At most 16 KB. */
  body: string
}

/** What a comment in one of the app's own formats says. */
export interface FormattedInput<Format extends string = string, Body = unknown> {
  format: Format
  /** What it says, as its format describes it. `text` mentions someone with a token, `@[user:ID]`. At most 16 KB. */
  body: Body
}

/** The types an app's options give comments, for typed inputs and records. */
export interface CommentsTypes {
  subjectType: string
  visibility: string
  anchor: AnchorInput
  content: { format?: string | undefined; body: unknown }
  threadFields: Record<string, unknown>
  commentFields: Record<string, unknown>
}

type VisibilityOf<Subject> = Subject extends { visibility?: infer Visibility }
  ? Visibility extends Readonly<Record<string, unknown>>
    ? keyof Visibility & string
    : never
  : never

type AnchorOf<Anchors> = Anchors extends readonly (infer Anchor)[]
  ? Anchor extends AnchorKind<infer Kind, infer Value>
    ? AnchorInput<Kind, Value>
    : never
  : never

type ContentOf<Formats> =
  | TextInput
  | (Formats extends readonly (infer Format)[]
      ? Format extends BodyFormat<infer Name, infer Body>
        ? FormattedInput<Name, Body>
        : never
      : never)

/** The types a set of options gives comments. */
export interface TypesOf<Options extends CommentsOptions> {
  subjectType: keyof Options["subjects"] & string
  visibility:
    | "default"
    | { [Name in keyof Options["subjects"]]: VisibilityOf<Options["subjects"][Name]> }[keyof Options["subjects"]]
  anchor: AnchorOf<Options["anchors"]>
  content: ContentOf<Options["formats"]>
  threadFields: Options["additionalFields"] extends { thread: infer Fields }
    ? InferFields<Fields>
    : Record<never, never>
  commentFields: Options["additionalFields"] extends { comment: infer Fields }
    ? InferFields<Fields>
    : Record<never, never>
}

/** The input of a write, which says who it belongs to. */
export interface ShownAuthor {
  /**
   * Who the page showed the caller as: the `author` in a read's `viewer`, as it was read. The call is refused when
   * they're someone else by now. A signed-in user can leave it out. Anyone else can't. For a guest, put the name they
   * typed in `name`.
   */
  author?: Author | null | undefined
}

/** A thread id, for calls about a thread. */
export interface ThreadTarget {
  /** The thread's id. */
  threadId: string
}

/** A comment id, for calls about a comment. */
export interface CommentTarget {
  /** The comment's id. */
  commentId: string
}

/** The input of `listThreads`. */
export interface ListThreadsInput<SubjectType extends string = string, AnchorKindName extends string = string> {
  /** The kind of record, such as `invoice`. */
  subjectType: SubjectType
  /** The record's id. */
  subjectId: string
  /** Only open or only resolved threads. */
  status?: "open" | "resolved" | undefined
  /** Only threads pinned with this kind of anchor. */
  anchorKind?: AnchorKindName | undefined
  /** `true` for threads pinned to a spot, `false` for threads on the whole record. */
  hasAnchor?: boolean | undefined
  /**
   * The values the app's own columns must have, each of its column's type, with a moment as ISO text such as
   * `2027-01-05T09:00:00Z`. Only columns declared with `index: true` can be used.
   */
  additionalFields?: Record<string, string | number | boolean | null> | undefined
  /** `lastActivityAt`, the default, puts the most recently active first. `createdAt` puts the newest first. */
  sort?: "lastActivityAt" | "createdAt" | undefined
  /** Where the next page starts, from the previous one, asked for with the same `sort`. */
  cursor?: string | undefined
  /** How many threads to list: 20 by default, at most 50. */
  limit?: number | undefined
}

/** The input of `listComments`. */
export interface ListCommentsInput {
  /** The thread's id. */
  threadId: string
  /** Where the next page starts, from the previous one or from `getThread`. */
  cursor?: string | undefined
  /** How many comments to list: 50 by default, at most 100. */
  limit?: number | undefined
}

/** The input of `countThreads`. */
export interface CountThreadsInput<SubjectType extends string = string> {
  /** The kind of record, such as `invoice`. */
  subjectType: SubjectType
  /** The records' ids, at most 50. */
  subjectIds: readonly string[]
}

/** The input of `suggestMentions`. */
export interface SuggestMentionsInput {
  /** The thread the comment is for. */
  threadId: string
  /** What's typed of a name or email so far. */
  query: string
}

/** The input of `suggestMentionsForNewThread`. */
export interface SuggestMentionsForNewThreadInput<SubjectType extends string = string> {
  /** The kind of record the thread will be on, such as `invoice`. */
  subjectType: SubjectType
  /** The record's id. */
  subjectId: string
  /** What's typed of a name or email so far. */
  query: string
}

/** What a thread starts with. */
export type FirstCommentInput<Types extends CommentsTypes = CommentsTypes> = Types["content"] & {
  /** The comment's ULID. The server makes one when it's left out. */
  id?: string | undefined
  /** Values for the app's own columns on the comment. */
  additionalFields?: Partial<Types["commentFields"]> | undefined
}

/** The input of `createThread`. */
export interface CreateThreadInput<Types extends CommentsTypes = CommentsTypes> {
  /** The thread's ULID, so a retry can't create it twice. The server makes one when it's left out. */
  id?: string | undefined
  /** The kind of record it's on, such as `invoice`. */
  subjectType: Types["subjectType"]
  /** The record's id. */
  subjectId: string
  /** Who can see it: `default`, for everyone who can see the record, or a visibility the app set up. */
  visibility?: Types["visibility"] | undefined
  /** The spot it's pinned to. Without one, it's on the whole record. */
  anchor?: Types["anchor"] | null | undefined
  /** The app's own data, at most 4 KB. Browsers can only send it when the app has a schema for it. */
  metadata?: Record<string, unknown> | null | undefined
  /** Values for the app's own columns on the thread. */
  additionalFields?: Partial<Types["threadFields"]> | undefined
  /** The comment it starts with. */
  comment: FirstCommentInput<Types>
}

/** The input of `reply`. */
export type ReplyInput<Types extends CommentsTypes = CommentsTypes> = Types["content"] & {
  /** The thread's id. */
  threadId: string
  /** The comment's ULID, so a retry can't create it twice. The server makes one when it's left out. */
  id?: string | undefined
  /** Values for the app's own columns on the comment. */
  additionalFields?: Partial<Types["commentFields"]> | undefined
}

type ChangedContent<Content> = Content extends { format?: infer Format; body: infer Body }
  ? {
      /** The format the body is in. Without one, it's the format the comment has. */
      format?: Format | undefined
      /** What it says now, as its format describes it. At most 16 KB. */
      body: Body
    }
  : never

/** The input of `editComment`. */
export type EditCommentInput<Types extends CommentsTypes = CommentsTypes> = ChangedContent<Types["content"]> & {
  /** The comment's id. */
  commentId: string
}

/** The input of `updateThread`. What's left out stays as it is. */
export interface UpdateThreadInput<Types extends CommentsTypes = CommentsTypes> {
  /** The thread's id. */
  threadId: string
  /** Takes the place of what it had, and `null` clears it. Browsers can only send it when the app has a schema for it. */
  metadata?: Record<string, unknown> | null | undefined
  /** Who can see it. Only moderators can change it. */
  visibility?: Types["visibility"] | undefined
  /** Values for the app's own columns on the thread. */
  additionalFields?: Partial<Types["threadFields"]> | undefined
}

/** The input of `updateAnchor`. */
export interface UpdateAnchorInput<Types extends CommentsTypes = CommentsTypes> {
  /** The thread's id. */
  threadId: string
  /** The spot it goes to. */
  anchor: Types["anchor"]
}
