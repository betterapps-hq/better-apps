import { AttachmentsError } from "@better-apps/attachments"
import type { AttachedFile } from "@better-apps/attachments/client"
import { chunk } from "@buildkitgg/typescript-utils"
import type { Actor } from "better-apps"
import { subHours } from "date-fns"
import type { AttachmentTypes } from "../appTypes"
import { app } from "./app.server"
import { appUrl } from "./url"

type RecordType = AttachmentTypes["subjectType"]

/** A file a page shows: a photo, or something to download. */
export interface ShownFile {
  id: string
  name: string
  contentType: string
  size: number
  url: string
}

const shown = ({ id, name, contentType, size, url }: AttachedFile): ShownFile => ({
  id,
  name,
  contentType,
  size,
  // A file on a record is always ready, so it has an address.
  url: url ?? ""
})

/** The files on some records, by the record's id. */
export async function filesOf(
  subjectType: RecordType,
  subjectIds: readonly string[]
): Promise<Map<string, ShownFile[]>> {
  const pages = await Promise.all(
    chunk([...subjectIds], 20).map((ids) => app.api.attachments.listFiles({ subjectType, subjectIds: ids }))
  )
  return new Map(
    pages.flatMap(({ files }) => Object.entries(files).map(([id, list]) => [id, (list ?? []).map(shown)] as const))
  )
}

interface FileContent {
  name: string
  contentType: string
  body: Uint8Array<ArrayBuffer>
}

/** Uploads a file for someone, the way their browser would. */
async function upload(
  actor: Actor,
  target: { subjectType: RecordType; subjectId?: string },
  { name, contentType, body }: FileContent
): Promise<string> {
  const { file, upload: to } = await app.api.attachments.createUpload(
    { name, contentType, size: body.length, ...target },
    { actor }
  )
  const response = await app.handler(
    new Request(new URL(to.url, appUrl), { method: to.method, headers: to.headers, body })
  )
  if (!response.ok) {
    throw new Error(`${name} couldn’t be uploaded: ${response.status}`)
  }
  await app.api.attachments.completeUpload({ fileId: file.id }, { actor })
  return file.id
}

/** Adds a file to a record. */
export const addFile = (actor: Actor, subjectType: RecordType, subjectId: string, file: FileContent) =>
  upload(actor, { subjectType, subjectId }, file)

/** Uploads a file for a record that's still to come. */
export const addDraft = (actor: Actor, subjectType: RecordType, file: FileContent) =>
  upload(actor, { subjectType }, file)

/** What's in a file, read at its own address. */
export async function readFile({ name, url }: Pick<ShownFile, "name" | "url">): Promise<Uint8Array<ArrayBuffer>> {
  const response = await app.handler(new Request(new URL(url, appUrl)))
  if (!response.ok) {
    throw new Error(`${name} couldn’t be read: ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

/** Puts a copy of a file on another record, since a record's file is its own. */
export async function copyFile(actor: Actor, file: ShownFile, subjectType: RecordType, subjectId: string) {
  const body = await readFile(file)
  return addFile(actor, subjectType, subjectId, { name: file.name, contentType: file.contentType, body })
}

/** Takes a file off a record, if it's still on it. */
export async function takeOff(subjectType: RecordType, subjectId: string, fileId: string): Promise<void> {
  try {
    await app.api.attachments.detach({ subjectType, subjectId, fileId })
  } catch (error) {
    if (!(error instanceof AttachmentsError && error.code === "NOT_FOUND")) {
      throw error
    }
  }
}

/**
 * Takes the pictures off a record that it doesn't use anymore, such as the one that was just `replaced`. Any other that
 * was added in the last hour stays, since a teammate may be about to save it. A later change takes it off if nobody did.
 */
export async function keepPictures(
  subjectType: RecordType,
  subjectId: string,
  used: readonly (string | null | undefined)[],
  replaced: string | null | undefined
): Promise<void> {
  const { files } = await app.api.attachments.listFiles({ subjectType, subjectIds: [subjectId] })
  const lately = subHours(new Date(), 1)
  for (const { id, attachedAt } of files[subjectId] ?? []) {
    if (!used.includes(id) && (id === replaced || attachedAt < lately)) {
      await takeOff(subjectType, subjectId, id)
    }
  }
}
