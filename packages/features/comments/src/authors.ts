// Who comments belong to, and what a browser is told about it.
import type { Author, SubjectRef } from "better-apps"
import type { Access } from "./access.js"
import { CommentsError } from "./errors.js"
import type { ShownAuthor } from "./options.js"
import type { Context } from "./runtime.js"
import type { Comment } from "./schema.js"

/** Who's reading a record's comments, and what they may do there, so a page shows the right buttons. */
export interface Viewer {
  /**
   * Who their comments would belong to, or `null` for someone unknown. Send it back with each write. The `id` of a
   * person a share was made for is a hash of theirs, so a forwarded link doesn't show whose address it holds.
   */
  author: Author | null
  /** Whether they can create threads, reply, resolve and reopen threads, and change their own. */
  canComment: boolean
  /** Whether they can delete any comment or thread, move any anchor and change who sees a thread. */
  canModerate: boolean
}

/** The id stored for an author: a user id, a guest's id, or the id an external or system author was given. */
export function authorIdOf(author: Author): string {
  return author.type === "user" ? author.userId : (author.id ?? "")
}

/** Whether an author wrote a comment. */
export function wrote(author: Author, comment: Comment): boolean {
  return comment.authorType === author.type && comment.authorId === authorIdOf(author)
}

/** An author as a browser may know them on a record: a person a share was made for has a hash for an id there. */
async function shownAuthor(author: Author, { subjectType, subjectId }: SubjectRef): Promise<Author> {
  if (author.type !== "external" || author.id === undefined) {
    return author
  }
  const data = new TextEncoder().encode(JSON.stringify([author.id, subjectType, subjectId]))
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data))
  return { ...author, id: Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("") }
}

/** What a read tells its caller about themselves. */
export async function viewerOf(context: Context, access: Access, ref: SubjectRef): Promise<Viewer> {
  const { author } = access
  return {
    author: author && !context.trusted ? await shownAuthor(author, ref) : author,
    canComment: access.comment && author !== null,
    canModerate: access.moderate
  }
}

/**
 * Who a write belongs to. It says which author its page showed, and that must still be who the caller is. So a write
 * from a page a user left open is refused once their session has ended, rather than posted as a guest, and so is one
 * typed as the person of another link. Only a guest's name comes from the write.
 */
export async function writerOf(context: Context, access: Access, ref: SubjectRef): Promise<Author> {
  const { author } = access
  const shown = context.trusted ? undefined : (context.input as ShownAuthor).author
  // A visitor without an account has to have been told who they'd write as. A user, or an author server code names, has
  // no need.
  const mustShow = context.author === null
  if (!author || (!shown && mustShow) || (shown?.type === "user" && author.type !== "user")) {
    throw new CommentsError("UNAUTHENTICATED", "Sign in to comment.")
  }
  if (!shown) {
    return author
  }
  const expected = await shownAuthor(author, ref)
  if (shown.type !== expected.type || authorIdOf(shown) !== authorIdOf(expected)) {
    throw new CommentsError("CONFLICT", "You'd write as someone else now. Load the comments again to see who.")
  }
  return shown.type === "guest" && author.type === "guest" ? { ...author, name: shown.name } : author
}
