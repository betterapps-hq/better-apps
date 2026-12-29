import { defineEvent, type ReceivedEventData, type Subjects } from "better-apps"
import { isOrgFile } from "./access.js"
import { exampleAttachment, exampleFile, exampleRecord } from "./examples.js"
import { fileSubjectType, type Attachment, type AttachmentFile } from "./schema.js"

/** A file as events carry it, without the token hash and what only the storage needs. */
export type EventFile = Omit<AttachmentFile, "uploadTokenHash" | "storageKey" | "etag">

/** Why a file was removed. */
export type FileDeletedReason = "deleted" | "detached" | "subjectRemoved" | "userRemoved" | "expired"

/**
 * Why a file came off a record: the person who attached it took it off, a moderator did, the file was deleted, its
 * record or the person whose file it was got removed, or it was `withdrawn` because its record went away, or out of the
 * person's reach, while it was attached.
 */
export type DetachReason = "detached" | "moderated" | "fileDeleted" | "subjectRemoved" | "userRemoved" | "withdrawn"

/** What both attachment events carry, so a subscriber never needs to query back. */
export interface AttachmentEventData {
  subjectType: string
  subjectId: string
  orgId: string
  attachment: Attachment
  file: EventFile
}

/** What `attachment.removed` carries. */
export interface AttachmentRemovedData extends AttachmentEventData {
  reason: DetachReason
  /** Whether it was one of many removed at once, such as by removing a record. Browsers hear of those per record. */
  bulk?: boolean | undefined
}

/** A record, as events name it. */
export interface RecordData {
  subjectType: string
  subjectId: string
}

const toFileSubject = ({ id }: { id: string }) => ({ subjectType: fileSubjectType, subjectId: id })

/** Whose the events about a file are. Only a file its organization keeps on its own is for everyone there. */
const ofFile = {
  getOrgId: ({ file }: { file: Pick<EventFile, "orgId"> }) => file.orgId,
  getSubjects: ({ file }: { file: Pick<EventFile, "id"> }) => [toFileSubject(file)],
  isRestricted: ({ file }: { file: Pick<EventFile, "owner" | "orgId"> }) => !isOrgFile(file)
}

/** Whose the events about a record's files are, and that record. */
const ofRecord = {
  getOrgId: ({ orgId }: { orgId: string }) => orgId,
  getSubjects: ({ subjectType, subjectId }: RecordData) => [{ subjectType, subjectId }],
  isRestricted: async ({ subjectType, subjectId }: RecordData, { subjects }: { subjects: Subjects }) =>
    subjects.isRestricted({ subjectType, subjectId })
}

/** Those about one of its files name that too. */
const ofAttachment = {
  ...ofRecord,
  getSubjects: ({ file, ...record }: RecordData & { file: Pick<EventFile, "id"> }) => [
    toFileSubject(file),
    ...ofRecord.getSubjects(record)
  ]
}

const attached: AttachmentEventData = {
  ...exampleRecord,
  attachment: exampleAttachment,
  // A file that was uploaded onto the record, so nobody else keeps it.
  file: { ...exampleFile, owner: null, subjectType: exampleRecord.subjectType }
}

/**
 * The events attachments emit. Browsers get them through `toClientEvent`, which checks the viewer can see the record.
 * Those about one file say which organization they're about.
 */
export const attachmentEvents = {
  "file.uploaded": defineEvent<{ file: EventFile }>({ ...ofFile, example: { file: exampleFile } }),
  "file.deleted": defineEvent<{ file: EventFile; reason: FileDeletedReason }>({
    ...ofFile,
    example: { file: exampleFile, reason: "deleted" }
  }),
  "attachment.added": defineEvent<AttachmentEventData>({ ...ofAttachment, example: attached }),
  "attachment.removed": defineEvent<AttachmentRemovedData>({
    ...ofAttachment,
    // What goes with something bigger is said once, by whoever removes that.
    isRestricted: async (data, context) =>
      data.reason === "subjectRemoved" || data.reason === "userRemoved" || ofRecord.isRestricted(data, context),
    example: { ...attached, reason: "detached" }
  }),
  "attachments.reordered": defineEvent<RecordData & { orgId: string; fileIds: string[] }>({
    ...ofRecord,
    example: { ...exampleRecord, fileIds: ["file_2_example", exampleFile.id] }
  }),
  /** Many of a record's files changed at once, such as a page of a removal. */
  "subject.changed": defineEvent<RecordData>(),
  "subject.moved": defineEvent<RecordData & { toOrgId: string }>(),
  "subject.removed": defineEvent<RecordData>(),
  "user.removed": defineEvent<{ userId: string }>(),
  "user.moved": defineEvent<{ userId: string; toUserId: string }>(),
  /**
   * Attachments' own: what's left of cleaning up after records that went away or moved, such as comments' threads,
   * continued in the next `app.deliverEvents()` run. Browsers never get it.
   */
  "cleanup.continued": defineEvent<{
    records: { subjectType: string; subjectIds: string[] }[]
    move?: { toOrgId: string; subject: { subjectType: string; subjectId: string } } | undefined
  }>()
}

/** The data of each attachments event as handlers get it, by type. Dates are ISO text. */
export type AttachmentsEventData = ReceivedEventData<typeof attachmentEvents>
