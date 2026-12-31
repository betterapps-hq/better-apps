// A comment's text as it's stored: plain words with a token for each person mentioned, one paragraph on each line.
import { mentionToken, parseMentions } from "@better-apps/mentions"

/** Words, or someone mentioned. */
export type CommentPart = string | { userId: string }

/** What people type that would read as the start of a token is stored with a backslash before it. */
const escaped = "\\@["
const plain = "@["

export const escapeText = (text: string) => text.replaceAll(plain, escaped)

/** Splits a comment's text at the people it mentions. */
export function partsOf(text: string): CommentPart[] {
  let parts: CommentPart[] = [text]
  for (const userId of parseMentions(text)) {
    parts = parts.flatMap((part) =>
      typeof part === "string"
        ? part.split(mentionToken(userId)).flatMap((words, index) => (index === 0 ? [words] : [{ userId }, words]))
        : [part]
    )
  }
  return parts.flatMap((part): CommentPart[] => {
    if (typeof part !== "string") {
      return [part]
    }
    return part === "" ? [] : [part.replaceAll(escaped, plain)]
  })
}
