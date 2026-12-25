import type { ReactionTypes } from "../appTypes"

export type Emoji = ReactionTypes["emoji"]

/** The reactions, in the order they show, with names for screen readers. */
export const reactionEmojis = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "🎉", name: "Celebrate" },
  { emoji: "😄", name: "Big smile" },
  { emoji: "👀", name: "Looking" }
] as const satisfies readonly { emoji: Emoji; name: string }[]

/** A comment as reactions and files know it. */
export const commentSubject = (commentId: string) =>
  ({ subjectType: "comments.comment", subjectId: commentId }) as const
