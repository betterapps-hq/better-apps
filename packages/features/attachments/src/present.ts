import type { Config } from "./config.js"
import type { EventFile } from "./events.js"
import type { Attachment, AttachmentFile } from "./schema.js"

/** Who keeps a file that's on its own: a user or an organization, by id. */
export interface FileOwner {
  type: "user" | "org"
  id: string
}

/** A file as actions return it. */
export interface FileInfo {
  id: string
  name: string
  contentType: string
  /** How many bytes it has. */
  size: number
  /** The organization it's in, or `null` for none, such as a draft's. */
  orgId: string | null
  /**
   * Who keeps a file that's on its own. `null` for a draft and for one a record keeps. Visitors, and people whom only a
   * share lets in, get `null` for a user too.
   */
  owner: FileOwner | null
  /** The user who uploaded it. `null` for visitors, and for people whom only a share lets in. */
  createdBy: string | null
  /** `pending` from the start of its upload until its bytes are checked, then `ready`. */
  status: "pending" | "ready"
  createdAt: Date
  /** When its upload finished, or `null` before then. */
  uploadedAt: Date | null
  /** When a draft or an unfinished upload is removed, or `null` once something keeps it. */
  expiresAt: Date | null
  /**
   * Where to download it, signed when the app has a `secret`; `null` until its bytes are confirmed. Without a host, it's
   * a path on the host that answered.
   */
  url: string | null
  /**
   * When a signed `url` stops working without the request's own sign-in, so it can be loaded again before then; `null`
   * for an unsigned one.
   */
  urlExpiresAt: Date | null
}

/** A file on a record, in the record's order. */
export interface AttachedFile extends FileInfo {
  /** The id of its place on the record. */
  attachmentId: string
  /** Where it is in the record's order. */
  position: number
  /**
   * The user who put it on the record, or `null` when the app did for no one. Always `null` for visitors, and for people
   * whom only a share lets in.
   */
  attachedBy: string | null
  /** When it was put on the record. */
  attachedAt: Date
}

/** A file as events carry it, without its upload token hash and what only the storage needs. */
export function eventFile(file: AttachmentFile): EventFile {
  const { uploadTokenHash: _hash, storageKey: _key, etag: _etag, ...rest } = file
  return rest
}

/** Where a file downloads from, signed until the next `downloadTtl` boundary, so a page that loads twice gets one URL. */
export async function downloadUrl(
  config: Config,
  file: AttachmentFile,
  now: number
): Promise<{ url: string; expiresAt: Date | null }> {
  const url = `${config.baseUrl}${config.path}/files/${encodeURIComponent(file.id)}/content`
  if (!config.signer) {
    return { url, expiresAt: null }
  }
  const window = config.downloadTtlMs
  const expires = Math.ceil((now + window) / window) * (window / 1000)
  return {
    url: `${url}?expires=${expires}&token=${await config.signer.sign(file.id, expires)}`,
    expiresAt: new Date(expires * 1000)
  }
}

/** A file's owner, from the row's `user:{userId}` or `org:{orgId}`. */
function toOwner(owner: string): FileOwner {
  const [type = ""] = owner.split(":", 1)
  return { type: type as FileOwner["type"], id: owner.slice(type.length + 1) }
}

/** A file as actions return it. */
export async function present(config: Config, file: AttachmentFile, now = Date.now()): Promise<FileInfo> {
  const download = file.status === "ready" ? await downloadUrl(config, file, now) : null
  return {
    id: file.id,
    name: file.name,
    contentType: file.contentType,
    size: file.size,
    orgId: file.orgId || null,
    owner: file.owner === null ? null : toOwner(file.owner),
    createdBy: file.createdBy,
    // A deleted file is never returned.
    status: file.status as FileInfo["status"],
    createdAt: file.createdAt,
    uploadedAt: file.uploadedAt,
    expiresAt: file.expiresAt,
    url: download?.url ?? null,
    urlExpiresAt: download?.expiresAt ?? null
  }
}

/** A file on a record as actions return it. */
export async function presentAttached(
  config: Config,
  file: AttachmentFile,
  attachment: Attachment,
  now = Date.now()
): Promise<AttachedFile> {
  return {
    ...(await present(config, file, now)),
    attachmentId: attachment.id,
    position: attachment.position,
    attachedBy: attachment.createdBy || null,
    attachedAt: attachment.createdAt
  }
}

/** A file without the ids of users, for visitors and for people whom only a share lets in. */
export function withoutUsers<File extends FileInfo | AttachedFile>(file: File): File {
  return {
    ...file,
    owner: file.owner?.type === "user" ? null : file.owner,
    createdBy: null,
    ...("attachedBy" in file && { attachedBy: null })
  }
}

/** A record's attachments in their order: by position, then when they were attached, then id. */
export function byPosition(a: Attachment, b: Attachment): number {
  if (a.position !== b.position) {
    return a.position - b.position
  }
  if (a.createdAt.getTime() !== b.createdAt.getTime()) {
    return a.createdAt.getTime() - b.createdAt.getTime()
  }
  return a.id < b.id ? -1 : 1
}
