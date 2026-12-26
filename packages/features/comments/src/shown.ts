// Threads and comments as whoever asks may see them. Reads, writes and live events all answer through these, so none of
// them shows more than another.
import type { Anchor } from "@better-apps/anchors"
import { replaceMentions } from "@better-apps/mentions"
import { lookupProfiles, type UserProfile } from "better-apps"
import type { ThreadView } from "./access.js"
import { wrote } from "./authors.js"
import { escapeMentions, textFormat } from "./formats.js"
import type { Config, Context } from "./runtime.js"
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
 * A comment as reads, writes and live events return it, with the columns the app added. Visitors, and people only a
 * share lets in, get no user ids and no metadata: `authorId` is `null`, `authorName` is also there for users, and
 * `body` is `null` in comments that aren't their own, whose `bodyText` has names in place of mentions.
 */
export type ShownComment<Fields = unknown> = Omit<Comment, "orgId" | "authorId"> & {
  /** The organization that owns the record, or `null` when the app has none. */
  orgId: string | null
  /** A user id, a guest's id, or the id of an external or system author. `null` without one, and for visitors. */
  authorId: string | null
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
export function commentUsers(config: Config, comments: readonly Comment[]): string[] {
  return comments.flatMap((comment) => {
    const format = config.formats.get(comment.format)
    const mentioned = comment.body === null || !format ? [] : format.mentions(comment.body)
    return comment.authorType === "user" ? [comment.authorId, ...mentioned] : mentioned
  })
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
 * A comment as its viewer may see it. The public gets text with names filled in, no user ids and no metadata, and the
 * body of their own comments, so they can edit them.
 */
export function showComment(
  config: Config,
  { asPublic, author }: ThreadView,
  comment: Comment,
  users: Record<string, UserProfile>
): ShownComment {
  const mine = author !== null && wrote(author, comment)
  const shown = { ...comment, orgId: comment.orgId || null, authorId: comment.authorId || null, mine }
  if (!asPublic) {
    return shown
  }
  const format = config.formats.get(comment.format)
  const names = (userId: string) => users[userId]?.name ?? undefined
  return {
    ...shown,
    authorId: null,
    authorName: comment.authorType === "user" ? (users[comment.authorId]?.name ?? null) : comment.authorName,
    body: mine ? publicBody(config, comment, names) : null,
    bodyText: comment.body === null || !format ? comment.bodyText : format.toText(comment.body, names),
    metadata: null
  }
}

/** A body without user ids: text has names where it mentioned someone, and a body in another format isn't given. */
function publicBody(config: Config, comment: Comment, names: (userId: string) => string | undefined): unknown {
  const { body } = comment
  if (body === null || (config.formats.get(comment.format)?.mentions(body) ?? []).length === 0) {
    return body
  }
  return comment.format === textFormat.name ? escapeMentions(replaceMentions(String(body), names)) : null
}

/** A comment a write changed, as its writer may see it. */
export async function showWritten(
  config: Config,
  context: Context,
  view: ThreadView,
  comment: Comment
): Promise<ShownComment> {
  const users = view.asPublic ? await lookupProfiles(context.identity, commentUsers(config, [comment])) : {}
  return showComment(config, view, comment, users)
}
