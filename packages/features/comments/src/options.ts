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
  /** Whether the actor can delete any comment or thread, move any anchor and change a thread's visibility. Nobody, by default. */
  canModerate?: Check<SubjectArgs> | undefined
  /** Extra visibilities, such as `staff`, each with a check saying who can see threads in it. */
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
  editComment?: Hook<EditCommentInput<Types>> | undefined
  deleteComment?: Hook<CommentTarget> | undefined
  resolveThread?: Hook<ThreadTarget> | undefined
  /** Also runs when a reply reopens a resolved thread, so a rule on reopening can't be skipped by replying. */
  reopenThread?: Hook<ThreadTarget> | undefined
  updateThread?: Hook<UpdateThreadInput<Types>> | undefined
  updateAnchor?: Hook<UpdateAnchorInput<Types>> | undefined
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

/** The types an app's options give comments, for typed inputs and records. */
export interface CommentsTypes {
  subjectType: string
  visibility: string
  anchor: { kind: string; value: unknown; version?: string | null | undefined }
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
    ? { kind: Kind; value: Value; version?: string | null | undefined }
    : never
  : never

type ContentOf<Formats> =
  | { format?: "text" | undefined; body: string }
  | (Formats extends readonly (infer Format)[]
      ? Format extends BodyFormat<infer Name, infer Body>
        ? { format: Name; body: Body }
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

/**
 * Who a write says it belongs to: the `author` a read's `viewer` showed, with the name a guest typed. When that's no
 * longer who the caller is, the write is refused, so nobody's words go out as someone else's. A signed-in user can leave
 * it out. Anyone else can't.
 */
export interface ShownAuthor {
  author?: Author | null | undefined
}

/** A thread id, for actions on a thread. */
export interface ThreadTarget {
  threadId: string
}

/** A comment id, for actions on a comment. */
export interface CommentTarget {
  commentId: string
}

/** The input of `createThread`. */
export type CreateThreadInput<Types extends CommentsTypes = CommentsTypes> = Types["content"] & {
  /** The thread's ULID, so a retry can't create it twice. The server makes one when it's left out. */
  id?: string | undefined
  /** The first comment's ULID. */
  commentId?: string | undefined
  subjectType: Types["subjectType"]
  subjectId: string
  visibility?: Types["visibility"] | undefined
  anchor?: Types["anchor"] | null | undefined
  metadata?: Record<string, unknown> | null | undefined
  fields?: Partial<Types["threadFields"]> | undefined
  commentFields?: Partial<Types["commentFields"]> | undefined
}

/** The input of `reply`. */
export type ReplyInput<Types extends CommentsTypes = CommentsTypes> = Types["content"] & {
  /** The comment's ULID, so a retry can't create it twice. */
  id?: string | undefined
  threadId: string
  fields?: Partial<Types["commentFields"]> | undefined
}

/** The input of `editComment`. */
export type EditCommentInput<Types extends CommentsTypes = CommentsTypes> = Types["content"] & { commentId: string }

/** The input of `updateThread`. */
export interface UpdateThreadInput<Types extends CommentsTypes = CommentsTypes> {
  threadId: string
  metadata?: Record<string, unknown> | null | undefined
  /** Moderators only. */
  visibility?: Types["visibility"] | undefined
  fields?: Partial<Types["threadFields"]> | undefined
}

/** The input of `updateAnchor`. */
export interface UpdateAnchorInput<Types extends CommentsTypes = CommentsTypes> {
  threadId: string
  /** `null` moves the thread to the whole subject. */
  anchor: Types["anchor"] | null
}
