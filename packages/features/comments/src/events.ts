import { defineEvent, type ReceivedEventData, type SubjectRef, type Subjects } from "better-apps"
import { isThreadRestricted } from "./access.js"
import { aboutComment, aboutThread, exampleComment, exampleLater, exampleThread } from "./examples.js"
import type { Comment, CommentThread } from "./schema.js"

/** What every thread event carries, so a subscriber never needs to query back. */
export interface ThreadEventData {
  subjectType: string
  subjectId: string
  orgId: string
  /** The thread after the change, or as it was before it was deleted. */
  thread: CommentThread
}

/** A thread event about one comment. */
export interface CommentEventData extends ThreadEventData {
  comment: Comment
}

/** A deleted thread, with the comments that went with it, so features attached to them can clean up. */
export interface ThreadDeletedData extends ThreadEventData {
  commentIds: string[]
}

/** A thread that moved to another organization with its record, and its comments that moved with it. */
export interface ThreadMovedData extends ThreadDeletedData {
  fromOrgId: string
}

/** Someone without an account whose words were erased, and the comments one step of `removePerson` erased. */
export interface PersonRemovedData {
  /** The id their comments had, such as the email address a link was made for. */
  id: string
  /** The organization it was kept to, or `null` for records outside any. Missing when it was everywhere. */
  orgId?: string | null | undefined
  commentIds: string[]
}

/** A thread's anchor, as `thread.anchorUpdated` reports the previous one. */
export interface StoredAnchor {
  kind: string
  value: unknown
  version: string | null
}

/** Whose the events about a thread and its comments are, and the record it's on. */
const ofThread = {
  getOrgId: ({ orgId }: { orgId: string }) => orgId,
  getSubjects: ({ subjectType, subjectId }: SubjectRef) => [{ subjectType, subjectId }],
  isRestricted: async (
    { thread }: { thread: Pick<CommentThread, "visibility" | "subjectType" | "subjectId"> },
    { subjects }: { subjects: Subjects }
  ) => isThreadRestricted(thread, subjects)
}

/**
 * The events comments emit. They stay on the server, because they can hold previous bodies and threads in restricted
 * visibilities; browsers get them only through `toClientEvent`. Those about a thread say which organization it's in, and
 * keep what was deleted or edited away from features that hear every event.
 */
export const commentEvents = {
  "thread.created": defineEvent<CommentEventData>({ ...ofThread, example: aboutComment }),
  "thread.updated": defineEvent<ThreadEventData & { previous: Partial<CommentThread> }>({
    ...ofThread,
    // `previous` can hold what only some people saw until now.
    isRestricted: async (data, context) =>
      (data.previous.visibility ?? "default") !== "default" || ofThread.isRestricted(data, context),
    example: { ...aboutThread, previous: { metadata: { priority: "low" } } }
  }),
  "comment.created": defineEvent<CommentEventData>({ ...ofThread, example: aboutComment }),
  "comment.edited": defineEvent<CommentEventData & { previousFormat: string; previousBody: unknown }>({
    ...ofThread,
    omit: ["previousFormat", "previousBody"],
    example: {
      ...aboutComment,
      comment: { ...exampleComment, editedAt: exampleLater },
      previousFormat: "text",
      previousBody: "Can we move the due date?"
    }
  }),
  "comment.deleted": defineEvent<CommentEventData & { previousBody: unknown; previousText: string }>({
    ...ofThread,
    omit: ["previousBody", "previousText"],
    example: {
      ...aboutComment,
      comment: { ...exampleComment, body: null, bodyText: "", deletedAt: exampleLater },
      previousBody: exampleComment.body,
      previousText: exampleComment.bodyText
    }
  }),
  "comment.mentioned": defineEvent<CommentEventData & { userId: string }>({
    ...ofThread,
    example: { ...aboutComment, userId: "user_2_example" }
  }),
  "thread.resolved": defineEvent<ThreadEventData>({
    ...ofThread,
    example: {
      ...aboutThread,
      thread: {
        ...exampleThread,
        status: "resolved",
        resolvedAt: exampleLater,
        resolvedBy: exampleComment.authorId,
        resolvedByType: "user"
      }
    }
  }),
  "thread.reopened": defineEvent<ThreadEventData>({ ...ofThread, example: aboutThread }),
  "thread.anchorUpdated": defineEvent<ThreadEventData & { previousAnchor: StoredAnchor | null }>({
    ...ofThread,
    example: { ...aboutThread, previousAnchor: null }
  }),
  "thread.deleted": defineEvent<ThreadDeletedData>({
    ...ofThread,
    example: { ...aboutThread, commentIds: [exampleComment.id] }
  }),
  "thread.moved": defineEvent<ThreadMovedData>({
    ...ofThread,
    omit: ["fromOrgId"],
    example: { ...aboutThread, commentIds: [exampleComment.id], fromOrgId: "org_2_example" }
  }),
  "subject.moved": defineEvent<{ subjectType: string; subjectId: string; toOrgId: string }>(),
  "subject.removed": defineEvent<{ subjectType: string; subjectId: string }>(),
  "user.removed": defineEvent<{ userId: string }>(),
  "person.removed": defineEvent<PersonRemovedData>()
}

/** The data of each comments event as handlers get it, by type. Dates are ISO text. */
export type CommentsEventData = ReceivedEventData<typeof commentEvents>
