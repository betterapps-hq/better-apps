// A made-up reaction for the examples of reactions' events, which share it.
import type { ReactionEventData } from "./events.js"

export const exampleReaction: ReactionEventData = {
  subjectType: "comments.comment",
  subjectId: "comment_example",
  orgId: "org_example",
  userId: "user_example",
  emoji: "👍"
}
