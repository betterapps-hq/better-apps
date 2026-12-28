// Made-up records for the examples of attachments' events, which share them.
import type { EventFile } from "./events.js"
import type { Attachment } from "./schema.js"

const createdAt = new Date("2027-01-05T09:30:00.000Z")

export const exampleRecord = { subjectType: "invoice", subjectId: "invoice_example", orgId: "org_example" }

/** A file its organization keeps on its own. */
export const exampleFile: EventFile = {
  id: "file_example",
  orgId: exampleRecord.orgId,
  owner: `org:${exampleRecord.orgId}`,
  createdBy: "user_example",
  name: "terms.pdf",
  contentType: "application/pdf",
  size: 48_213,
  status: "ready",
  subjectType: null,
  target: null,
  expiresAt: null,
  uploadClosesAt: new Date("2027-01-05T10:30:00.000Z"),
  createdAt,
  uploadedAt: new Date("2027-01-05T09:30:02.000Z")
}

export const exampleAttachment: Attachment = {
  id: "attachment_example",
  fileId: exampleFile.id,
  ...exampleRecord,
  position: 0,
  slot: 0,
  createdBy: exampleFile.createdBy,
  createdAt
}
