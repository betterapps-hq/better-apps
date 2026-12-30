import { maxIdLength, type Author } from "better-apps"
import { z } from "zod"
import { limits } from "./content.js"
import type {
  CommentTarget,
  CountThreadsInput,
  CreateThreadInput,
  EditCommentInput,
  ListCommentsInput,
  ListThreadsInput,
  ReplyInput,
  ShownAuthor,
  SuggestMentionsForNewThreadInput,
  SuggestMentionsInput,
  ThreadTarget,
  UpdateAnchorInput,
  UpdateThreadInput
} from "./options.js"
import { isUlid } from "./ulid.js"

// Shapes only. Comments, anchors, metadata and additional fields are checked by their limits, anchor kind, schema or
// field type once any hook has run.

const newId = z.string().refine(isUlid, "Ids are ULIDs.")
const rowId = z.string().min(1).max(64)
const subjectType = z.string().min(1).max(64)
const subjectId = z.string().min(1).max(maxIdLength)
const cursor = z.string().min(1).max(512).optional()
const record = z.record(z.string(), z.unknown())
const fields = record.optional()
const visibility = z.string().min(1).max(64).optional()
const anchor = z.strictObject({
  kind: z.string().min(1).max(64),
  value: z.unknown(),
  version: z.string().max(255).nullish()
})
const personId = z.string().min(1).max(maxIdLength)
/** The author a read showed. Only a guest's name counts, since the server knows everyone else's. */
const author: z.ZodType<Author | null | undefined, Author | null | undefined> = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("user"), userId: personId }),
    z.strictObject({ type: z.literal("external"), name: z.string(), id: personId.optional() }),
    z.strictObject({ type: z.literal("guest"), name: z.string().trim().max(limits.guestName), id: personId }),
    z.strictObject({ type: z.literal("system"), name: z.string(), id: personId.optional() })
  ])
  .nullish()
const content = { text: z.string(), body: z.unknown().optional() }
const query = z.string().max(100)

type Check<Input> = z.ZodType<Input, Input>

interface Inputs {
  listThreads: Check<ListThreadsInput>
  listComments: Check<ListCommentsInput>
  countThreads: Check<CountThreadsInput>
  createThread: Check<CreateThreadInput & ShownAuthor>
  updateThread: Check<UpdateThreadInput & ShownAuthor>
  updateAnchor: Check<UpdateAnchorInput & ShownAuthor>
  reply: Check<ReplyInput & ShownAuthor>
  editComment: Check<EditCommentInput & ShownAuthor>
  /** For reads of one thread. */
  thread: Check<ThreadTarget>
  /** For writes to a thread that take nothing else. */
  threadWrite: Check<ThreadTarget & ShownAuthor>
  /** For reads of one comment. */
  comment: Check<CommentTarget>
  /** For writes to a comment that take nothing else. */
  commentWrite: Check<CommentTarget & ShownAuthor>
  suggestMentions: Check<SuggestMentionsInput>
  suggestMentionsForNewThread: Check<SuggestMentionsForNewThreadInput>
  removeSubject: Check<{ subjectType: string; subjectId: string }>
  moveSubject: Check<{ subjectType: string; subjectId: string; toOrgId: string | null }>
  removeUser: Check<{ userId: string }>
  removePerson: Check<{ id: string; orgId?: string | null | undefined }>
  recountThreads: Check<
    { threadIds: string[] } | { subjectType: string; subjectId: string; cursor?: string | undefined }
  >
}

export const inputs: Inputs = {
  listThreads: z.strictObject({
    subjectType,
    subjectId,
    status: z.enum(["open", "resolved"]).optional(),
    anchorKind: z.string().min(1).max(64).optional(),
    hasAnchor: z.boolean().optional(),
    additionalFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
    sort: z.enum(["lastActivityAt", "createdAt"]).optional(),
    cursor,
    limit: z.number().int().min(1).max(limits.maxThreadsPerPage).optional()
  }),
  listComments: z.strictObject({
    threadId: rowId,
    cursor,
    limit: z.number().int().min(1).max(limits.maxCommentsPerPage).optional()
  }),
  countThreads: z.strictObject({
    subjectType,
    subjectIds: z.array(subjectId).min(1).max(limits.subjectsPerCount)
  }),
  createThread: z.strictObject({
    author,
    id: newId.optional(),
    subjectType,
    subjectId,
    visibility,
    anchor: anchor.nullish(),
    metadata: record.nullish(),
    additionalFields: fields,
    comment: z.strictObject({ id: newId.optional(), additionalFields: fields, ...content })
  }),
  updateThread: z.strictObject({
    author,
    threadId: rowId,
    metadata: record.nullish(),
    visibility,
    additionalFields: fields
  }),
  updateAnchor: z.strictObject({ author, threadId: rowId, anchor }),
  reply: z.strictObject({ author, threadId: rowId, id: newId.optional(), additionalFields: fields, ...content }),
  editComment: z.strictObject({ author, commentId: rowId, ...content }),
  thread: z.strictObject({ threadId: rowId }),
  threadWrite: z.strictObject({ author, threadId: rowId }),
  comment: z.strictObject({ commentId: rowId }),
  commentWrite: z.strictObject({ author, commentId: rowId }),
  suggestMentions: z.strictObject({ threadId: rowId, query }),
  suggestMentionsForNewThread: z.strictObject({ subjectType, subjectId, query }),
  removeSubject: z.strictObject({ subjectType, subjectId }),
  moveSubject: z.strictObject({ subjectType, subjectId, toOrgId: z.string().max(maxIdLength).nullable() }),
  removeUser: z.strictObject({ userId: personId }),
  removePerson: z.strictObject({ id: personId, orgId: z.string().max(maxIdLength).nullish() }),
  recountThreads: z.union([
    z.strictObject({ threadIds: z.array(rowId).min(1).max(limits.maxThreadsPerPage) }),
    z.strictObject({ subjectType, subjectId, cursor })
  ])
}
