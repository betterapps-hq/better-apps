import { defineMentionSource, parseMentions, type MentionHandlers } from "@better-apps/mentions"
import type { CommentsEventData } from "./events.js"
import { commentSubjectTypes } from "./subjects.js"

const subjectType = commentSubjectTypes.comment

/**
 * Records comments' mentions for the mentions feature, so each user can list where they were mentioned:
 * `mentions({ sources: [commentMentions] })`. A mention's record is the comment, and its group the thread.
 */
export const commentMentions = defineMentionSource({
  feature: "comments",
  subjectTypes: [subjectType],
  events: {
    "comment.mentioned": ({ data: { userId, thread, comment } }) => ({
      add: [
        {
          userId,
          authorId: comment.authorType === "user" ? comment.authorId : null,
          subjectType,
          subjectId: comment.id,
          groupId: thread.id,
          excerpt: comment.bodyText
        }
      ]
    }),
    // Body text keeps mentions as tokens in every format, so it says who an edited comment still mentions.
    "comment.edited": ({ data: { comment } }) => ({
      edit: [{ subjectType, subjectId: comment.id, keep: parseMentions(comment.bodyText), excerpt: comment.bodyText }]
    }),
    "comment.deleted": ({ data: { comment } }) => ({ remove: [{ subjectType, subjectId: comment.id }] }),
    "thread.moved": ({ data: { thread } }) => ({ moveGroups: [thread.id] }),
    "thread.deleted": ({ data: { thread } }) => ({ removeGroups: [thread.id] }),
    "user.removed": ({ data: { userId } }) => ({ removeUsers: [userId] }),
    // An excerpt holds what they wrote.
    "person.removed": ({ data: { commentIds } }) => ({
      remove: commentIds.map((subjectId) => ({ subjectType, subjectId }))
    })
  } satisfies MentionHandlers<CommentsEventData>
})
