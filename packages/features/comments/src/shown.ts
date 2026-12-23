// Threads and comments as whoever asks may see them. Reads, writes and live events all answer through these, so none of
// them shows more than another.
import { replaceMentions } from "@better-apps/mentions"
import type { IdentityUser } from "better-apps"
import type { ThreadView } from "./access.js"
import { wrote } from "./authors.js"
import { escapeMentions, textFormat } from "./formats.js"
import { lookupUsers, type Config, type Context } from "./runtime.js"
import type { Comment, CommentThread } from "./schema.js"

/** A comment as reads, writes and live events return it. */
export type ShownComment<Message = Comment> = Message & {
  /** Whether it belongs to whoever asked, so they can edit and delete it while they can comment. */
  mine: boolean
}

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
export function showThread(view: ThreadView, thread: CommentThread): CommentThread {
  return view.asPublic ? { ...thread, createdBy: "", resolvedBy: null, metadata: null } : thread
}

/**
 * A comment as its viewer may see it. The public gets text with names filled in, no user ids and no metadata, and the
 * body of their own comments, so they can edit them.
 */
export function showComment(
  config: Config,
  { asPublic, author }: ThreadView,
  comment: Comment,
  users: Record<string, IdentityUser>
): ShownComment {
  const mine = author !== null && wrote(author, comment)
  if (!asPublic) {
    return { ...comment, mine }
  }
  const format = config.formats.get(comment.format)
  const names = (userId: string) => users[userId]?.name ?? undefined
  return {
    ...comment,
    authorId: "",
    authorName: comment.authorType === "user" ? (users[comment.authorId]?.name ?? null) : comment.authorName,
    body: mine ? publicBody(config, comment, names) : null,
    bodyText: comment.body === null || !format ? comment.bodyText : format.toText(comment.body, names),
    metadata: null,
    mine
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
  const users = view.asPublic ? await lookupUsers(context, commentUsers(config, [comment])) : {}
  return showComment(config, view, comment, users)
}
