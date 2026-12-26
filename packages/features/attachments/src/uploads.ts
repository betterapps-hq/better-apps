// Uploads: `createUpload` checks and writes a pending row and says where to send the bytes, the bytes go straight to
// storage or through the upload route, and `completeUpload` checks what arrived and marks the file ready.
import type { Actor, SubjectRef, WriteOperation } from "better-apps"
import { attachmentsOfFiles, canSeeFiles, orgOf, orgOwner, requireActor, userOwner, type Context } from "./access.js"
import { checkLimits, settingsOf, type Config, type Limits } from "./config.js"
import { AttachmentsError } from "./errors.js"
import { cleanContentType, cleanName } from "./files.js"
import type { CreateUploadInput, FileInput } from "./options.js"
import { eventFile, present, presentAttached, type AttachedFile, type FileInfo } from "./present.js"
import { addLinks, requireUploader } from "./records.js"
import { deleteFiles } from "./removals.js"
import { fileModel, type AttachmentFile } from "./schema.js"
import { randomToken, sha256Hex } from "./tokens.js"

/** Where and how to send an upload's bytes. */
export interface UploadRequest {
  /**
   * The storage's own address when it signs uploads, or the `upload` route's. Without a host, it's a path on the host
   * that answered.
   */
  url: string
  method: "PUT"
  /**
   * Headers to send, with what lets the upload in. Browsers set `content-length` from the body themselves, so clients
   * skip it when the platform refuses to set it.
   */
  headers: Record<string, string>
  /** When the address stops taking the bytes. */
  expiresAt: Date
}

/** What `createUpload` returns. */
export interface CreateUploadResult {
  /** The pending file. */
  file: FileInfo
  /** Where to send its bytes. */
  upload: UploadRequest
}

/** What `completeUpload` returns. */
export interface CompleteUploadResult {
  /** The ready file. */
  file: FileInfo
  /** The file with its place on its record, or `null` for a draft and for a file on its own. */
  attachment: AttachedFile | null
}

/** Where an upload goes, checked: its limits, organization, owner, and the record it's aimed at. */
async function placeUpload(
  config: Config,
  context: Context,
  actor: Actor,
  input: CreateUploadInput
): Promise<{ limits: Limits; orgId: string; owner: string | null; subjectType: string | null; target: string | null }> {
  if (input.subjectType !== undefined) {
    const settings = settingsOf(config, input.subjectType)
    if (input.subjectId === undefined) {
      // A draft joins an organization only when it's attached, in its record's.
      return { limits: settings, orgId: "", owner: null, subjectType: input.subjectType, target: null }
    }
    const ref: SubjectRef = { subjectType: input.subjectType, subjectId: input.subjectId }
    await requireUploader(settings, context, ref)
    return {
      limits: settings,
      orgId: await orgOf(context.subjects, ref, actor),
      owner: null,
      subjectType: input.subjectType,
      target: input.subjectId
    }
  }
  const { standalone } = config
  if (!standalone) {
    throw new AttachmentsError(
      "INVALID_INPUT",
      "Choose a record for this file. Files on their own aren't allowed here."
    )
  }
  if (standalone.rules.canUpload && !(await standalone.rules.canUpload(actor))) {
    throw new AttachmentsError("FORBIDDEN", "You can't upload files here.")
  }
  const orgId = actor.orgId ?? ""
  const ownerKind = input.owner ?? (orgId ? "org" : "user")
  if (ownerKind === "org" && !orgId) {
    throw new AttachmentsError("INVALID_INPUT", "Only people in an organization can upload its files.")
  }
  return {
    limits: standalone,
    orgId,
    owner: ownerKind === "org" ? orgOwner(orgId) : userOwner(actor.userId),
    subjectType: null,
    target: null
  }
}

/**
 * How many files a person has that storage can still take bytes for without a record's checks: unfinished uploads,
 * drafts, and deleted uploads whose address hasn't closed, since a signed address can't be revoked.
 */
async function openUploads(context: Context, userId: string, now: Date): Promise<number> {
  const counts = await Promise.all([
    context.db.count({
      model: fileModel,
      where: [
        { field: "createdBy", value: userId },
        { field: "status", operator: "in", value: ["pending", "ready"] },
        { field: "expiresAt", operator: "gt", value: now }
      ]
    }),
    context.db.count({
      model: fileModel,
      where: [
        { field: "createdBy", value: userId },
        { field: "status", value: "deleted" },
        { field: "uploadClosesAt", operator: "gt", value: now }
      ]
    })
  ])
  return counts[0] + counts[1]
}

/** Checks an upload, writes its pending row, and returns where to send the bytes. */
export async function createUpload(config: Config, context: Context): Promise<CreateUploadResult> {
  const input = context.input as CreateUploadInput
  const actor = requireActor(context, "Sign in to upload files.")
  const contentType = cleanContentType(input.contentType)
  if (!contentType) {
    throw new AttachmentsError("INVALID_INPUT", `"${input.contentType}" isn't a media type.`)
  }
  const place = await placeUpload(config, context, actor, input)
  checkLimits(place.limits, contentType, input.size)
  const now = Date.now()
  const id = crypto.randomUUID()
  const storageKey = `attachments/${id}`
  const expiresAt = new Date(now + config.uploadTtlMs)
  const signed = await config.storage.createUploadUrl?.(storageKey, {
    contentType,
    size: input.size,
    expiresIn: Math.floor(config.uploadTtlMs / 1000)
  })
  const token = signed ? null : randomToken()
  const file = await context.db.create<AttachmentFile>({
    model: fileModel,
    data: {
      id,
      orgId: place.orgId,
      owner: place.owner,
      createdBy: actor.userId,
      name: cleanName(input.name),
      contentType,
      size: input.size,
      storageKey,
      status: "pending",
      subjectType: place.subjectType,
      target: place.target,
      uploadTokenHash: token ? await sha256Hex(token) : null,
      expiresAt,
      uploadClosesAt: expiresAt,
      etag: null,
      createdAt: context.now,
      uploadedAt: null
    }
  })
  // Drafts and unfinished uploads skip a record's checks until they're attached, so each person has only so many. The
  // count comes after the row is written, so uploads started at once can't all pass a count that saw none of them.
  if ((await openUploads(context, actor.userId, new Date(now))) > config.maxDrafts) {
    await context.db.deleteMany({ model: fileModel, where: [{ field: "id", value: id }] })
    throw new AttachmentsError(
      "LIMIT_EXCEEDED",
      `You can have up to ${config.maxDrafts} files uploading or waiting to be added. Add or remove some first.`
    )
  }
  const request = signed ?? {
    url: `${config.baseUrl}${config.path}/files/${encodeURIComponent(id)}/content`,
    headers: { "content-type": contentType, "upload-token": token as string }
  }
  return { file: await present(config, file, now), upload: { ...request, method: "PUT", expiresAt } }
}

const noUpload = () => new AttachmentsError("NOT_FOUND", "That upload doesn't exist, or it expired.")

/** The caller's own upload, or `NOT_FOUND`. Trusted server code can finish anyone's. */
async function ownUpload(context: Context, fileId: string): Promise<AttachmentFile> {
  const file = await context.db.findOne<AttachmentFile>({ model: fileModel, where: [{ field: "id", value: fileId }] })
  const mine = file !== null && (context.trusted || file.createdBy === context.actor?.userId)
  if (!file || !mine || file.status === "deleted") {
    throw noUpload()
  }
  return file
}

/**
 * What finishing a finished file again answers: the file and its place on the record that keeps it, as the first time.
 * It's `NOT_FOUND` for someone who can't see the file anymore, such as after losing access to its record, so finishing
 * again never renews a signed URL. Trusted server code sees every file.
 */
async function finishedAlready(config: Config, context: Context, file: AttachmentFile): Promise<CompleteUploadResult> {
  if (!context.trusted && !(await canSeeFiles(context, context.actor, [file]))[0]) {
    throw noUpload()
  }
  // A file a record keeps is on that record only.
  const [link] = file.owner === null ? await attachmentsOfFiles(context.db, [file.id]) : []
  return { file: await present(config, file), attachment: link ? await presentAttached(config, file, link) : null }
}

/**
 * Checks what storage holds against the pending row and marks the file ready. A file aimed at a record is attached in
 * the same batch. Finishing a file that's already ready answers the same again, to someone who can still see it.
 */
export async function completeUpload(config: Config, context: Context): Promise<CompleteUploadResult> {
  const { fileId } = context.input as FileInput
  if (!context.trusted) {
    requireActor(context, "Sign in to upload files.")
  }
  const file = await ownUpload(context, fileId)
  if (file.status === "ready") {
    return finishedAlready(config, context, file)
  }
  // An expired upload no longer counts toward `maxDrafts` and waits for the sweep, so finishing it late can't make a
  // draft past the cap.
  const now = new Date()
  if (file.expiresAt !== null && file.expiresAt.getTime() <= now.getTime()) {
    throw noUpload()
  }
  const stored = await config.storage.head(file.storageKey)
  if (!stored) {
    throw new AttachmentsError("CONFLICT", "The file hasn't arrived yet. Send it, then finish the upload.")
  }
  const storedType = stored.contentType === null ? file.contentType : cleanContentType(stored.contentType)
  if (stored.size !== file.size || storedType !== file.contentType) {
    await config.storage.delete([file.storageKey])
    throw new AttachmentsError("INVALID_INPUT", "The file that arrived doesn't match the upload. Send it again.")
  }
  const keptByRecord = file.target !== null
  const ref: SubjectRef | null = keptByRecord
    ? { subjectType: file.subjectType as string, subjectId: file.target as string }
    : null
  // The record may have moved since the upload started, so a file it keeps takes the organization it's attached in.
  const orgId = ref ? await orgOf(context.subjects, ref, context.actor) : file.orgId
  const expiresAt = file.owner === null && !keptByRecord ? new Date(now.getTime() + config.draftTtlMs) : null
  const ready: AttachmentFile = {
    ...file,
    orgId,
    status: "ready",
    uploadTokenHash: null,
    expiresAt,
    target: null,
    etag: stored.etag,
    uploadedAt: now
  }
  const markReady: WriteOperation = {
    type: "update",
    model: fileModel,
    where: [
      { field: "id", value: file.id },
      { field: "status", value: "pending" },
      { field: "expiresAt", operator: "gt", value: now },
      // An upload `moveUser` handed to another user meanwhile is theirs to finish.
      { field: "createdBy", value: file.createdBy }
    ],
    update: {
      orgId,
      status: "ready",
      uploadTokenHash: null,
      expiresAt,
      target: null,
      etag: stored.etag,
      uploadedAt: ready.uploadedAt
    }
  }
  // Emitted once the update matched, and written after it, so an upload that expired or lost a race isn't reported.
  let isFirst = false
  const announce = () => {
    isFirst = true
    context.emit("file.uploaded", { file: eventFile(ready) })
  }
  /** Another call finished it meanwhile, such as a retry whose first answer was lost, or it was deleted or expired. */
  const finishedElsewhere = async () => {
    const current = await ownUpload(context, file.id)
    if (current.status !== "ready") {
      throw noUpload()
    }
    return finishedAlready(config, context, current)
  }
  if (!ref) {
    const [updated] = await context.db.batch([markReady])
    if (!updated) {
      return finishedElsewhere()
    }
    announce()
    return { file: await present(config, ready), attachment: null }
  }
  let attached: AttachedFile | undefined
  try {
    // Who can add files may have changed since the upload started, such as on a record that's locked now.
    if (!context.trusted) {
      await requireUploader(settingsOf(config, ref.subjectType), context, ref)
    }
    ;[attached] = await addLinks(config, context, ref, [ready], {
      orgId,
      attachedBy: file.createdBy,
      before: [markReady],
      guarded: [file.id],
      conflict: "That upload was finished somewhere else, or it expired.",
      committed: announce
    })
  } catch (error) {
    if (error instanceof AttachmentsError && error.code === "CONFLICT") {
      return finishedElsewhere()
    }
    // A record that went away, filled up or stopped taking the person's files leaves the upload with nowhere to go.
    if (error instanceof AttachmentsError) {
      await deleteFiles(config, context, [file], "detached")
    }
    throw error
  }
  // A finish that found the file on its record already answers with what the other one saved.
  return isFirst && attached ? { file: await present(config, ready), attachment: attached } : finishedElsewhere()
}
