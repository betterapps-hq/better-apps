// Files on records: attaching, taking off, reordering and listing them, a person's own files, and deleting files.
import { isInOwningOrg, type Actor, type SubjectRef, type WriteOperation } from "better-apps"
import {
  canPlaceIn,
  canSeeFiles,
  isUnkept,
  orgOf,
  orgOwner,
  orgsOf,
  ownsFile,
  requireActor,
  sightOfFile,
  sightOfRecords,
  userOwner,
  type Context
} from "./access.js"
import { freeSlots } from "./cleanup.js"
import { checkLimits, limits, settingsOf, type Config, type Settings } from "./config.js"
import { AttachmentsError } from "./errors.js"
import type {
  AttachInput,
  DetachInput,
  FileInput,
  ListFilesInput,
  ListOwnFilesInput,
  ReorderInput,
  SettingsInput
} from "./options.js"
import {
  byPosition,
  eventFile,
  present,
  presentAttached,
  withoutUsers,
  type AttachedFile,
  type FileInfo
} from "./present.js"
import { deleteFiles, filesById, purge, removeLinks, retried } from "./removals.js"
import { attachmentModel, fileModel, type Attachment, type AttachmentFile } from "./schema.js"

/** What `attach` returns. */
export interface AttachResult {
  /** Every file named, in the order named, with its place on the record. */
  files: AttachedFile[]
}

/** What `listFiles` returns. */
export interface ListFilesResult {
  /** Each record's files in order, by subject id. A record that doesn't exist, or the caller can't see, has `null`. */
  files: Record<string, AttachedFile[] | null>
}

/** What `getFile` returns. */
export interface GetFileResult {
  file: FileInfo
}

/** What `listOwnFiles` returns. */
export interface ListOwnFilesResult {
  files: FileInfo[]
  /** Send it back for the next page. `null` on the last one. */
  cursor: string | null
}

const fileNotFound = () => new AttachmentsError("NOT_FOUND", "That file doesn't exist, or you can't see it.")

/** Whether someone who can see a record may add files to it. A public one is for its organization, by default. */
async function canUpload(
  { rules }: Settings,
  { subjects }: Pick<Context, "subjects">,
  actor: Actor,
  ref: SubjectRef
): Promise<boolean> {
  if (rules.canUpload) {
    return rules.canUpload({ actor, ...ref })
  }
  return !(await subjects.isPublic(ref)) || isInOwningOrg(actor, await orgOf(subjects, ref, actor))
}

/** The signed-in user who may add files to a record, or the error that says why they can't. */
export async function requireUploader(settings: Settings, context: Context, ref: SubjectRef): Promise<Actor> {
  const actor = requireActor(context, "Sign in to add files.")
  if (!(await context.subjects.canView(actor, ref))) {
    throw new AttachmentsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  if (!(await canUpload(settings, context, actor, ref))) {
    throw new AttachmentsError("FORBIDDEN", "You can't add files here.")
  }
  return actor
}

/** A record's attachments in one organization. */
async function attachmentsOn(context: Pick<Context, "db">, ref: SubjectRef, orgId: string): Promise<Attachment[]> {
  return context.db.findMany<Attachment>({
    model: attachmentModel,
    where: [
      { field: "subjectType", value: ref.subjectType },
      { field: "subjectId", value: ref.subjectId },
      { field: "orgId", value: orgId }
    ]
  })
}

/** Options for `addLinks`. */
interface LinkOptions {
  /** The record's organization, as the caller read it and wrote it into the files in `before`. */
  orgId: string
  /** Who the attachments name as having attached the files, or `""` for trusted server code acting for no one. */
  attachedBy: string
  /** Writes that run first in the same batch, such as marking an upload ready. */
  before: readonly WriteOperation[]
  /** The files whose update in `before` must match, in the same order. */
  guarded: readonly string[]
  /** Why a guarded update matched nothing, as the `CONFLICT` error says it. */
  conflict: string
  /** Runs once the batch committed with every guarded update matching, such as to emit `file.uploaded`. */
  committed?: (() => void) | undefined
}

/**
 * Puts files on a record after its files, in the record's free places, so the database holds `maxFiles` even when two
 * uploads finish at once. A `guarded` file whose update matched nothing, because it expired, was deleted or was
 * attached elsewhere meanwhile, takes its attachment back off and leaves the file to whatever changed it. Then the
 * record is checked again, and files on a record that went away, or out of reach, meanwhile come back off as
 * `withdrawn`, as do files on a record that moved to another organization since the caller read `orgId`, so a file and
 * its attachment always agree on the organization. Returns every file with its place on the record, also those that
 * were on it already.
 */
export async function addLinks(
  config: Config,
  context: Context,
  ref: SubjectRef,
  files: readonly AttachmentFile[],
  { orgId, attachedBy, before, guarded, conflict, committed }: LinkOptions
): Promise<AttachedFile[]> {
  const settings = settingsOf(config, ref.subjectType)
  const { actor } = context
  const added = await retried(async () => {
    const existing = await attachmentsOn(context, ref, orgId)
    const already = new Map(existing.map((row) => [row.fileId, row]))
    const adding = files.filter((file) => !already.has(file.id))
    if (adding.length > 0 && existing.length + adding.length > settings.maxFiles) {
      throw new AttachmentsError("LIMIT_EXCEEDED", `A record here can have up to ${settings.maxFiles} files.`)
    }
    const slots = freeSlots(new Set(existing.map((row) => row.slot)), settings.maxFiles, adding.length)
    const first = Math.max(-1, ...existing.map((row) => row.position)) + 1
    const now = new Date()
    const links: Attachment[] = adding.map((file, index) => ({
      id: crypto.randomUUID(),
      fileId: file.id,
      orgId,
      subjectType: ref.subjectType,
      subjectId: ref.subjectId,
      position: first + index,
      slot: slots[index] as number,
      createdBy: attachedBy,
      createdAt: now
    }))
    for (const [index, link] of links.entries()) {
      context.emit("attachment.added", {
        subjectType: ref.subjectType,
        subjectId: ref.subjectId,
        orgId,
        attachment: link,
        file: eventFile(adding[index] as AttachmentFile)
      })
    }
    const results = await context.db.batch([
      ...before,
      ...links.map((data): WriteOperation => ({ type: "create", model: attachmentModel, data }))
    ])
    const failed = new Set(guarded.filter((_, index) => results[index] === null))
    const placed = new Map([...already, ...links.map((link) => [link.fileId, link] as const)])
    return { links, failed, placed }
  })
  const lost = added.links.filter((link) => added.failed.has(link.fileId))
  if (lost.length > 0) {
    await removeLinks(config, context, lost, "withdrawn", { keepFiles: true })
    throw new AttachmentsError("CONFLICT", conflict)
  }
  if (added.failed.size === 0) {
    committed?.()
  }
  const visible = context.trusted || (actor !== null && (await context.subjects.canView(actor, ref)))
  if (!visible || (await orgOf(context.subjects, ref, actor)) !== orgId) {
    await removeLinks(config, context, added.links, "withdrawn")
    throw new AttachmentsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  const now = Date.now()
  return Promise.all(
    files.map(async (file) => presentAttached(config, file, added.placed.get(file.id) as Attachment, now))
  )
}

/**
 * Puts drafts and files kept on their own on a record: the caller's drafts and files they can see. Trusted server code
 * skips the record's access checks. With an `author` user, it acts for them: only their drafts and the files they keep
 * on their own. Without one, it attaches anyone's drafts and files kept on their own in the record's organization,
 * credited to no one.
 */
export async function attach(config: Config, context: Context): Promise<AttachResult> {
  const input = context.input as AttachInput
  const settings = settingsOf(config, input.subjectType)
  const ref: SubjectRef = { subjectType: input.subjectType, subjectId: input.subjectId }
  const { trusted } = context
  const actor = trusted ? null : await requireUploader(settings, context, ref)
  const { author } = context
  const userId = actor?.userId ?? (author?.type === "user" ? author.userId : null)
  const fileIds = [...new Set(input.fileIds)]
  const found = await filesById(context.db, fileIds)
  const files = fileIds.map((id) => found.get(id)).filter((file) => file?.status === "ready") as AttachmentFile[]
  if (files.length < fileIds.length) {
    throw fileNotFound()
  }
  const kept = files.filter((file) => file.owner !== null)
  // Server code acting for someone attaches only the files they keep, since it can't check what else they could see.
  const seen = actor
    ? await canSeeFiles(context, actor, kept)
    : kept.map((file) => userId === null || file.owner === userOwner(userId))
  const orgId = await orgOf(context.subjects, ref, actor)
  const now = new Date()
  const drafts: string[] = []
  let onRecord: Set<string> | undefined
  for (const file of files) {
    if (isUnkept(file)) {
      if (userId !== null && file.createdBy !== userId) {
        throw fileNotFound()
      }
      if ((file.expiresAt as Date).getTime() <= now.getTime()) {
        throw new AttachmentsError("CONFLICT", "That upload expired. Upload the file again.")
      }
      // A draft holds only its uploader's own bytes, so it goes on a record in any organization and joins the record's.
      drafts.push(file.id)
    } else if (file.owner !== null) {
      if (!seen[kept.indexOf(file)]) {
        throw fileNotFound()
      }
      if (!canPlaceIn(userId, file, orgId)) {
        throw new AttachmentsError("INVALID_INPUT", "That file can't go on records in this organization.")
      }
    } else {
      onRecord ??= new Set((await attachmentsOn(context, ref, orgId)).map((row) => row.fileId))
      if (!onRecord.has(file.id)) {
        throw new AttachmentsError("INVALID_INPUT", "That file is on another record. Upload it again to add it here.")
      }
      continue
    }
    checkLimits(settings, file.contentType, file.size)
  }
  const before = drafts.map((id): WriteOperation => ({
    type: "update",
    model: fileModel,
    where: [
      { field: "id", value: id },
      { field: "status", value: "ready" },
      { field: "expiresAt", operator: "gt", value: now },
      // A draft handed to another user meanwhile, by `moveUser`, is no longer this caller's to attach.
      ...(userId === null ? [] : [{ field: "createdBy", value: userId }])
    ],
    update: { expiresAt: null, subjectType: input.subjectType, orgId }
  }))
  const attaching = files.map((file) =>
    drafts.includes(file.id) ? { ...file, expiresAt: null, subjectType: input.subjectType, orgId } : file
  )
  return {
    files: await addLinks(config, context, ref, attaching, {
      orgId,
      attachedBy: userId ?? "",
      before,
      guarded: drafts,
      conflict: "That file was added somewhere else, or it expired. Upload it again."
    })
  }
}

/**
 * Takes a file off a record: the person who put it there while `canUpload` allows them, so a locked record keeps its
 * files, a moderator, or trusted server code.
 */
export async function detach(config: Config, context: Context): Promise<void> {
  const input = context.input as DetachInput
  const settings = settingsOf(config, input.subjectType)
  const ref: SubjectRef = { subjectType: input.subjectType, subjectId: input.subjectId }
  const { trusted } = context
  if (!trusted) {
    const actor = requireActor(context, "Sign in to remove files.")
    if (!(await context.subjects.canView(actor, ref))) {
      throw new AttachmentsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
    }
  }
  const { actor } = context
  const orgId = await orgOf(context.subjects, ref, actor)
  const find = async () =>
    context.db.findOne<Attachment>({
      model: attachmentModel,
      where: [
        { field: "subjectType", value: ref.subjectType },
        { field: "subjectId", value: ref.subjectId },
        { field: "orgId", value: orgId },
        { field: "fileId", value: input.fileId }
      ]
    })
  const notOnRecord = () => new AttachmentsError("NOT_FOUND", "That file isn't on this record.")
  const link = await find()
  if (!link) {
    throw notOnRecord()
  }
  const own = actor !== null && link.createdBy === actor.userId
  const moderator =
    trusted ||
    (actor !== null &&
      isInOwningOrg(actor, orgId) &&
      settings.rules.canModerate !== undefined &&
      (await settings.rules.canModerate({ actor, ...ref })))
  if (!own && !moderator) {
    throw new AttachmentsError("FORBIDDEN", "You can't remove other people's files here.")
  }
  if (!moderator && actor && !(await canUpload(settings, context, actor, ref))) {
    throw new AttachmentsError("FORBIDDEN", "You can't remove files here.")
  }
  try {
    await removeLinks(config, context, [link], own ? "detached" : "moderated")
  } catch (error) {
    // Another removal, such as from another tab, got there first.
    throw (await find()) ? error : notOnRecord()
  }
}

/** Puts a record's files in a new order. `fileIds` must list every file on it. */
export async function reorder(config: Config, context: Context): Promise<void> {
  const input = context.input as ReorderInput
  const settings = settingsOf(config, input.subjectType)
  const ref: SubjectRef = { subjectType: input.subjectType, subjectId: input.subjectId }
  const actor = await requireUploader(settings, context, ref)
  const orgId = await orgOf(context.subjects, ref, actor)
  const links = await attachmentsOn(context, ref, orgId)
  const byFile = new Map(links.map((link) => [link.fileId, link]))
  const fileIds = [...new Set(input.fileIds)]
  if (fileIds.length !== links.length || fileIds.some((id) => !byFile.has(id))) {
    throw new AttachmentsError("CONFLICT", "The files on this record changed. Load them again.")
  }
  if (fileIds.every((fileId, position) => byFile.get(fileId)?.position === position)) {
    return
  }
  // Every position is written, not just the ones that changed since this read, so when reorders from two tabs race,
  // the record ends in the order of whichever saves last rather than a mix of both.
  const updates = fileIds.map((fileId, position): WriteOperation => ({
    type: "update",
    model: attachmentModel,
    where: [{ field: "id", value: (byFile.get(fileId) as Attachment).id }],
    update: { position }
  }))
  context.emit("attachments.reordered", { ...ref, orgId, fileIds })
  await context.db.batch(updates)
}

/** Each record's files in order, by subject id, with `null` for records the caller can't see. */
export async function listFiles(config: Config, context: Context): Promise<ListFilesResult> {
  const input = context.input as ListFilesInput
  settingsOf(config, input.subjectType)
  const ids = [...new Set(input.subjectIds)]
  const refs = ids.map((subjectId) => ({ subjectType: input.subjectType, subjectId }))
  const sights = await sightOfRecords(context, refs)
  const sightOfId = new Map(ids.map((id, index) => [id, sights[index]]))
  const result: ListFilesResult["files"] = Object.fromEntries(ids.map((id) => [id, sightOfId.get(id) ? [] : null]))
  const shown = refs.filter(({ subjectId }) => sightOfId.get(subjectId))
  if (shown.length === 0) {
    return { files: result }
  }
  const orgIds = await orgsOf(context.subjects, shown, context.actor)
  const orgOfRecord = new Map(shown.map((ref, index) => [ref.subjectId, orgIds[index]]))
  const links = (
    await context.db.findMany<Attachment>({
      model: attachmentModel,
      where: [
        { field: "subjectType", value: input.subjectType },
        { field: "subjectId", operator: "in", value: shown.map((ref) => ref.subjectId) }
      ]
    })
  ).filter((link) => orgOfRecord.get(link.subjectId) === link.orgId)
  const files = await filesById(
    context.db,
    links.map((link) => link.fileId)
  )
  const now = Date.now()
  for (const link of links.sort(byPosition)) {
    const file = files.get(link.fileId)
    if (file?.status === "ready") {
      const shownFile = await presentAttached(config, file, link, now)
      result[link.subjectId]?.push(sightOfId.get(link.subjectId) === "full" ? shownFile : withoutUsers(shownFile))
    }
  }
  return { files: result }
}

/** One file, if the caller can see it. */
export async function getFile(config: Config, context: Context): Promise<GetFileResult> {
  const { fileId } = context.input as FileInput
  const file = await context.db.findOne<AttachmentFile>({ model: fileModel, where: [{ field: "id", value: fileId }] })
  if (!file || file.status === "deleted") {
    throw fileNotFound()
  }
  const sight = await sightOfFile(context, file)
  if (!sight) {
    throw context.actor ? fileNotFound() : new AttachmentsError("UNAUTHENTICATED", "Sign in to see this file.")
  }
  const shown = await present(config, file)
  return { file: sight === "full" ? shown : withoutUsers(shown) }
}

// A page cursor holds the last row's time and id, so files that share a time are never skipped or repeated.
function encodeCursor(file: AttachmentFile): string {
  return btoa(JSON.stringify([file.createdAt.toISOString(), file.id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [time, id] = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as unknown[]
    const createdAt = new Date(String(time))
    if (typeof time === "string" && typeof id === "string" && !Number.isNaN(createdAt.getTime())) {
      return { createdAt, id }
    }
  } catch {
    // Reported below.
  }
  throw new AttachmentsError("INVALID_INPUT", "That page cursor isn't valid.")
}

/** A page of the caller's own files, or their organization's, newest first. */
export async function listOwnFiles(config: Config, context: Context): Promise<ListOwnFilesResult> {
  const input = context.input as ListOwnFilesInput
  const actor = requireActor(context, "Sign in to see your files.")
  const orgId = actor.orgId ?? ""
  if (input.owner === "org" && !orgId) {
    return { files: [], cursor: null }
  }
  const owner = input.owner === "org" ? orgOwner(orgId) : userOwner(actor.userId)
  const limit = input.limit ?? limits.ownFilesPerPage
  const rows = await context.db.findMany<AttachmentFile>({
    model: fileModel,
    where: [
      { field: "owner", value: owner },
      { field: "status", value: "ready" }
    ],
    sortBy: [
      { field: "createdAt", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    after: input.cursor ? decodeCursor(input.cursor) : undefined,
    limit: limit + 1
  })
  const page = rows.slice(0, limit)
  const now = Date.now()
  return {
    files: await Promise.all(page.map(async (file) => present(config, file, now))),
    cursor: rows.length > limit ? encodeCursor(page.at(-1) as AttachmentFile) : null
  }
}

/**
 * Deletes a file: the caller's own upload or draft, or a file kept on its own by its owner or a manager. One a record
 * keeps only comes off its record, unless trusted server code deletes it.
 */
export async function deleteFile(config: Config, context: Context): Promise<void> {
  const { fileId } = context.input as FileInput
  const actor = context.trusted ? null : requireActor(context, "Sign in to delete files.")
  const file = await context.db.findOne<AttachmentFile>({ model: fileModel, where: [{ field: "id", value: fileId }] })
  if (!file || file.status === "deleted") {
    throw fileNotFound()
  }
  if (actor) {
    if (file.status === "pending" || isUnkept(file)) {
      if (file.createdBy !== actor.userId) {
        throw fileNotFound()
      }
    } else if (file.owner === null || !ownsFile(actor, file)) {
      const [seen] = await canSeeFiles(context, actor, [file], context.request)
      if (!seen) {
        throw fileNotFound()
      }
      throw file.owner === null
        ? new AttachmentsError("CONFLICT", "Remove this file from its record instead.")
        : new AttachmentsError("FORBIDDEN", "You can't delete other people's files.")
    } else if (file.owner.startsWith("org:")) {
      const canManage = config.standalone?.rules.canManage
      if (canManage && !(await canManage({ actor, orgId: file.orgId }))) {
        throw new AttachmentsError("FORBIDDEN", "You can't delete your organization's files.")
      }
    }
  }
  if (file.status === "pending") {
    // A finish under way could make the file ready and put it on its record between reading and deleting it, so it's
    // taken while it's still pending, which the finish then can't change. When the finish got there first, the file is
    // read again and deleted as it is now, which for a file on its record means taking it off first.
    const taken = await context.db.update<AttachmentFile>({
      model: fileModel,
      where: [
        { field: "id", value: fileId },
        { field: "status", value: "pending" }
      ],
      update: { status: "deleted", expiresAt: null }
    })
    if (!taken) {
      return deleteFile(config, context)
    }
    // An unfinished upload is on no record and was never reported, so only its bytes and row are left to go.
    await purge(config, context.db, [file])
    return
  }
  if ((await deleteFiles(config, context, [file], "deleted")) === 0) {
    // Another removal took it first, or an attach put it on a record meanwhile, so it's read again for which.
    await deleteFile(config, context)
  }
}

/** What files a record of a subject type takes, or a file on its own without one. */
export interface AttachmentSettings {
  /** The media types allowed, such as `application/pdf` or `image/*`, or `null` for any. */
  contentTypes: string[] | null
  /** The largest file, in bytes. */
  maxSize: number
  /** How many files one record holds, or `null` for files on their own. */
  maxFiles: number | null
}

/** The limits files are checked against, such as for a picker's `accept`. */
export async function getSettings(config: Config, context: Context): Promise<AttachmentSettings> {
  const { subjectType } = context.input as SettingsInput
  if (subjectType === undefined) {
    if (!config.standalone) {
      throw new AttachmentsError("INVALID_INPUT", "Files on their own aren't allowed here.")
    }
    const { contentTypes, maxSize } = config.standalone
    return { contentTypes, maxSize, maxFiles: null }
  }
  const { contentTypes, maxSize, maxFiles } = settingsOf(config, subjectType)
  return { contentTypes, maxSize, maxFiles }
}
