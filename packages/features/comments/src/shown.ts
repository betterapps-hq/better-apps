// Threads and comments as whoever asks may see them. Reads, writes and live events all answer through these, so none of
// them shows more than another.
import type { Anchor } from "@better-apps/anchors"
import { parseMentions, replaceMentions } from "@better-apps/mentions"
import { lookupProfiles, type UserProfile } from "better-apps"
import type { ThreadView } from "./access.js"
import { wrote } from "./authors.js"
import { escapeMentions } from "./content.js"
import type { Context } from "./runtime.js"
import type { Comment, CommentThread } from "./schema.js"

/**
 * A thread as reads, writes and live events return it, with the columns the app added. Visitors, and people only a
 * share lets in, get no user ids and no metadata: `createdBy`, `resolvedBy` and `metadata` are `null`.
 */
export type ShownThread<Fields = unknown> = Omit<
  CommentThread,
  "orgId" | "anchorKind" | "anchor" | "anchorVersion" | "createdBy"
> & {
  /** The organization that owns the record, or `null` when the app has none. */
  orgId: string | null
  /** The spot it's pinned to, as `updateAnchor` takes it, or `null` for the whole record. */
  anchor: Anchor | null
  /** Whoever started it, of the type `createdByType` says. `null` without an id, and for visitors. */
  createdBy: string | null
} & Fields

/**
 * A comment as reads, writes and live events return it, with the columns the app added. `body` has the type the app's
 * schema gives it. Visitors, and people only a
 * share lets in, get no user ids and no metadata: `authorId` is `null`, `authorName` is also there for users, `text` has
 * names in place of mentions, and `body` is `null` in comments that aren't their own.
 */
export type ShownComment<Fields = unknown, Body = unknown> = Omit<Comment, "orgId" | "authorId" | "body"> & {
  /** The organization that owns the record, or `null` when the app has none. */
  orgId: string | null
  /** A user id, a guest's id, or the id of an external or system author. `null` without one, and for visitors. */
  authorId: string | null
  /** The app's own JSON for what it says. `null` without any, once it's deleted, and in what others say to visitors. */
  body: Body | null
  /** Whether it belongs to whoever asked, so they can edit and delete it while they can comment. */
  mine: boolean
} & Fields

/** The user ids a thread itself holds. People without an account aren't looked up as users. */
export function threadUsers(thread: CommentThread): string[] {
  return [
    ...(thread.createdByType === "user" ? [thread.createdBy] : []),
    // Threads resolved before the type was stored have none, and only users could resolve them.
    ...(thread.resolvedBy !== null && (thread.resolvedByType ?? "user") === "user" ? [thread.resolvedBy] : [])
  ]
}

/** The users comments name: user authors, and everyone mentioned. */
export function commentUsers(comments: readonly Comment[]): string[] {
  return comments.flatMap(({ authorType, authorId, text }) => [
    ...(authorType === "user" ? [authorId] : []),
    ...parseMentions(text)
  ])
}

/** A thread as its viewer may see it. The public gets no user ids or metadata. */
export function showThread(
  view: ThreadView,
  { anchorKind, anchor, anchorVersion, ...thread }: CommentThread
): ShownThread {
  const shown = {
    ...thread,
    orgId: thread.orgId || null,
    anchor: anchorKind === null ? null : { kind: anchorKind, value: anchor, version: anchorVersion },
    createdBy: thread.createdBy || null,
    resolvedBy: thread.resolvedBy || null
  }
  return view.asPublic ? { ...shown, createdBy: null, resolvedBy: null, metadata: null } : shown
}

/**
 * A comment as its viewer may see it. The public gets text with names filled in, no user ids and no metadata. Nobody
 * knows what a `body` holds, so they only get that of their own comments, to edit them, when it mentions nobody.
 */
export function showComment(
  { asPublic, author }: ThreadView,
  comment: Comment,
  users: Record<string, UserProfile>
): ShownComment {
  const mine = author !== null && wrote(author, comment)
  const shown = { ...comment, orgId: comment.orgId || null, authorId: comment.authorId || null, mine }
  if (!asPublic) {
    return shown
  }
  const mentionsNobody = parseMentions(comment.text).length === 0
  return {
    ...shown,
    authorId: null,
    authorName: comment.authorType === "user" ? (users[comment.authorId]?.name ?? null) : comment.authorName,
    // Still in the notation of a comment's text, so everyone's is shown the same way, and a name can't read as a mention.
    text: mentionsNobody
      ? comment.text
      : escapeMentions(replaceMentions(comment.text, (userId) => users[userId]?.name ?? undefined)),
    body: mine && mentionsNobody ? comment.body : null,
    metadata: null
  }
}

/** A comment a write changed, as its writer may see it. */
export async function showWritten(context: Context, view: ThreadView, comment: Comment): Promise<ShownComment> {
  const users = view.asPublic ? await lookupProfiles(context.identity, commentUsers([comment])) : {}
  return showComment(view, comment, users)
}
