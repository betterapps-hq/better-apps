import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import { fileModel, attachmentModel, type AttachmentFile, type Attachment } from "../src/schema.js"

export function seedAttachments(
  random: SeedContext,
  subjects: readonly { id: string; orgId: string; authorId: string; createdAt: Date }[]
) {
  const files: AttachmentFile[] = [],
    attachments: Attachment[] = []
  for (const { id: subjectId, orgId, authorId: createdBy, createdAt } of subjects) {
    if (!random.chance(0.2)) {
      continue
    }
    const fileId = random.id(),
      subjectType = "comments.comment"
    const uploadedAt = new Date(createdAt.getTime() - 1000)
    files.push({
      id: fileId,
      orgId,
      owner: null,
      createdBy,
      name: fileId + ".pdf",
      contentType: "application/pdf",
      size: 1024 + random.popularity(4_000_000),
      storageKey: "fixtures/" + fileId,
      status: "ready",
      subjectType,
      target: null,
      uploadTokenHash: null,
      expiresAt: null,
      uploadClosesAt: new Date(createdAt.getTime() + 600000),
      etag: random.id(),
      createdAt: new Date(createdAt.getTime() - 60000),
      uploadedAt
    })
    attachments.push({
      id: random.id(),
      fileId,
      orgId,
      subjectType,
      subjectId,
      position: 0,
      slot: 0,
      createdBy,
      createdAt
    })
  }
  return { [fileModel]: files, [attachmentModel]: attachments }
}
