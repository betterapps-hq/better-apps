import type { Author, FeatureSchema, FieldAttribute } from "better-apps"

/** Typed columns an app adds to threads or comments. The CLI generates them with the rest of the schema. */
export interface AdditionalFields {
  thread?: Readonly<Record<string, FieldAttribute>> | undefined
  comment?: Readonly<Record<string, FieldAttribute>> | undefined
}

type FieldValueOf<Field extends FieldAttribute> = Field["type"] extends "string"
  ? string
  : Field["type"] extends "number"
    ? number
    : Field["type"] extends "boolean"
      ? boolean
      : Field["type"] extends "date"
        ? Date
        : Field["type"] extends "string[]"
          ? string[]
          : Field["type"] extends "number[]"
            ? number[]
            : Field["type"] extends readonly (infer Value extends string)[]
              ? Value
              : unknown

/** The values of additional fields as rows hold them. Optional fields may be `null`. */
export type InferFields<Fields> = {
  -readonly [Name in keyof Fields]: Fields[Name] extends FieldAttribute
    ? Fields[Name]["required"] extends false
      ? FieldValueOf<Fields[Name]> | null
      : FieldValueOf<Fields[Name]>
    : never
}

/** One conversation at one place in a subject. */
export type CommentThread = {
  id: string
  /** The organization that owns the subject, or `""` when the app has none. */
  orgId: string
  /** The kind of record it's on, such as `invoice`. */
  subjectType: string
  /** The record's id. */
  subjectId: string
  /** `default`, or a visibility the subject type declares, such as `staff`. */
  visibility: string
  /** The kind of spot it's pinned to. `null` means the whole subject. */
  anchorKind: string | null
  /** Where it's pinned, as its kind describes it. */
  anchor: unknown
  /** The content version the anchor was made against, such as a deploy, commit or document revision. */
  anchorVersion: string | null
  status: "open" | "resolved"
  /** When it was resolved, or `null` while it's open. */
  resolvedAt: Date | null
  /** Whoever resolved it, of the type `resolvedByType` says. */
  resolvedBy: string | null
  /** What kind of author resolved it. */
  resolvedByType: Author["type"] | null
  /** Whoever started it: a user id, or an id of the type `createdByType` says. */
  createdBy: string
  /** What kind of author started it. */
  createdByType: Author["type"]
  createdAt: Date
  /** When the newest comment was written, deleted or not. */
  lastActivityAt: Date
  /** Comments that aren't deleted. */
  commentCount: number
  /** The app's own data. */
  metadata: Record<string, unknown> | null
}

/** One message in a thread. */
export type Comment = {
  id: string
  threadId: string
  orgId: string
  /**
   * `user`, `external` for someone the app or a share names, `guest` for someone nobody has, or `system` for bots.
   * Nobody checked a guest's name, so say they're a guest beside it.
   */
  authorType: Author["type"]
  /** A user id, a guest's id, or the id of an external or system author. `""` without one. */
  authorId: string
  /**
   * The name of anyone but a user, whom the identity adapter looks up. `""` is a guest who gave none, and `null` a user,
   * or someone whose name was erased.
   */
  authorName: string | null
  /** The format of `body`, such as `text`. */
  format: string
  /** `null` once the comment is deleted, or its author removed. */
  body: unknown
  /** Plain text from the format, with mentions as tokens. Empty once deleted. */
  bodyText: string
  createdAt: Date
  /** When it was last edited, or `null`. */
  editedAt: Date | null
  /** When it was deleted, or `null`. A deleted comment stays in its thread without what it said. */
  deletedAt: Date | null
  /** The app's own data. */
  metadata: Record<string, unknown> | null
}

/** Every kind of author, as the columns that say whose an id is store them. */
const authorTypes = ["user", "external", "guest", "system"] as const satisfies readonly Author["type"][]

export const threadModel = "commentThread"
export const commentModel = "comment"

/** The comments tables, with the app's additional fields. */
export function commentsSchema(additional: AdditionalFields = {}): FeatureSchema {
  return {
    [threadModel]: {
      fields: {
        orgId: { type: "string", defaultValue: "" },
        subjectType: { type: "string" },
        subjectId: { type: "string" },
        visibility: { type: "string", defaultValue: "default" },
        anchorKind: { type: "string", required: false },
        anchor: { type: "json", required: false },
        anchorVersion: { type: "string", required: false },
        status: { type: ["open", "resolved"], defaultValue: "open" },
        resolvedAt: { type: "date", required: false },
        resolvedBy: { type: "string", required: false },
        resolvedByType: { type: authorTypes, required: false },
        createdBy: { type: "string" },
        createdByType: { type: authorTypes, defaultValue: "user" },
        createdAt: { type: "date" },
        lastActivityAt: { type: "date" },
        commentCount: { type: "number", defaultValue: 0 },
        metadata: { type: "json", required: false },
        ...additional.thread
      },
      // Both start with the record, since counts, moves and removals look its threads up in every organization.
      // Better Auth's schema format indexes declared fields only, so ties on time are broken by the id outside the index.
      indexes: [
        { fields: ["subjectType", "subjectId", "orgId", "lastActivityAt"], name: "comment_thread_by_activity" },
        { fields: ["subjectType", "subjectId", "orgId", "createdAt"], name: "comment_thread_by_creation" }
      ]
    },
    [commentModel]: {
      fields: {
        threadId: { type: "string", references: { model: threadModel, field: "id", onDelete: "cascade" } },
        orgId: { type: "string", defaultValue: "" },
        authorType: { type: authorTypes },
        authorId: { type: "string" },
        authorName: { type: "string", required: false },
        format: { type: "string", defaultValue: "text" },
        body: { type: "json", required: false },
        bodyText: { type: "string", defaultValue: "" },
        createdAt: { type: "date" },
        editedAt: { type: "date", required: false },
        deletedAt: { type: "date", required: false },
        metadata: { type: "json", required: false },
        ...additional.comment
      },
      indexes: [
        { fields: ["threadId", "createdAt"], name: "comment_by_thread" },
        { fields: ["authorType", "authorId"], name: "comment_by_author" }
      ]
    }
  }
}
