// Made-up records for the examples of comments' events, which share them.
import type { CommentEventData, ThreadEventData } from "./events.js"
import type { Comment, CommentThread } from "./schema.js"

const writtenAt = new Date("2027-01-05T09:30:00.000Z")

/** When something happened to them afterwards. */
export const exampleLater = new Date("2027-01-05T14:00:00.000Z")

export const exampleThread: CommentThread = {
  id: "thread_example",
  orgId: "org_example",
  subjectType: "invoice",
  subjectId: "invoice_example",
  visibility: "default",
  anchorKind: "element",
  anchor: { selector: "#due-date" },
  anchorVersion: null,
  status: "open",
  resolvedAt: null,
  resolvedBy: null,
  resolvedByType: null,
  createdBy: "user_example",
  createdByType: "user",
  createdAt: writtenAt,
  lastActivityAt: writtenAt,
  commentCount: 1,
  metadata: { priority: "high" }
}

export const exampleComment: Comment = {
  id: "comment_example",
  threadId: exampleThread.id,
  orgId: exampleThread.orgId,
  authorType: "user",
  authorId: "user_example",
  authorName: null,
  format: "text",
  body: "Can we move the due date to Friday?",
  bodyText: "Can we move the due date to Friday?",
  createdAt: writtenAt,
  editedAt: null,
  deletedAt: null,
  metadata: null
}

/** What every event about a thread has. */
export const aboutThread: ThreadEventData = {
  subjectType: exampleThread.subjectType,
  subjectId: exampleThread.subjectId,
  orgId: exampleThread.orgId,
  thread: exampleThread
}

/** What every event about a comment has. */
export const aboutComment: CommentEventData = { ...aboutThread, comment: exampleComment }
