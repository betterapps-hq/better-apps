// The routes that move a file's bytes, both at `{path}/files/:fileId/content`: `PUT` takes an upload through the server,
// and `GET` serves a download, checked against the file's records each time.
import type { RouteContext } from "better-apps"
import { canSeeFiles } from "./access.js"
import type { Config } from "./config.js"
import { AttachmentsError } from "./errors.js"
import { cleanContentType, contentDisposition, isInline, previewTypes } from "./files.js"
import { fileModel, type AttachmentFile } from "./schema.js"
import { hasBody, type StorageRange, type StoredBody } from "./storage.js"
import { sha256Hex } from "./tokens.js"

const gone = () => new AttachmentsError("NOT_FOUND", "That upload doesn't exist, or it expired.")
const notFound = () => new AttachmentsError("NOT_FOUND", "That file doesn't exist, or you can't see it.")
// The bytes were replaced after the upload was checked, such as through a signed address used again.
const changed = () =>
  new AttachmentsError("CONFLICT", "This file changed after it was uploaded, so it can't be downloaded.")

/** Takes an upload's bytes, checked against its token, its expiry, and the type and size it was declared with. */
export async function upload(config: Config, { request, params, db, now }: RouteContext): Promise<Response> {
  const token = request.headers.get("upload-token") ?? ""
  const file = await db.findOne<AttachmentFile>({ model: fileModel, where: [{ field: "id", value: params.fileId }] })
  if (
    !file ||
    file.status !== "pending" ||
    !file.uploadTokenHash ||
    // The stored hash is compared to a hash of the token, so timing reveals nothing about the token.
    (await sha256Hex(token)) !== file.uploadTokenHash ||
    (file.expiresAt?.getTime() ?? 0) <= now.getTime()
  ) {
    throw gone()
  }
  if (cleanContentType(request.headers.get("content-type") ?? "") !== file.contentType) {
    throw new AttachmentsError("INVALID_INPUT", `Send the file as ${file.contentType}, as the upload said.`)
  }
  const exactly = `Send exactly ${file.size} bytes, as the upload said.`
  const tooLarge = () =>
    new AttachmentsError(
      "PAYLOAD_TOO_LARGE",
      `That's more than the ${file.size} bytes the upload said. Send exactly that many.`
    )
  const length = request.headers.get("content-length")
  if (length !== null && Number(length) > file.size) {
    throw tooLarge()
  }
  if (length !== null && length !== String(file.size)) {
    throw new AttachmentsError("INVALID_INPUT", exactly)
  }
  // A body without a length, such as a chunked one, is counted as it arrives, so storage never takes more than `size`.
  const count = { bytes: 0, ended: false }
  const counted = (request.body ?? new Blob().stream()).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        count.bytes += chunk.byteLength
        if (count.bytes > file.size) {
          controller.error(new Error(exactly))
        } else {
          controller.enqueue(chunk)
        }
      },
      flush(controller) {
        count.ended = true
        if (count.bytes < file.size) {
          controller.error(new Error(exactly))
        }
      }
    })
  )
  try {
    await config.storage.put(file.storageKey, counted, { size: file.size, contentType: file.contentType })
  } catch (error) {
    if (count.bytes > file.size) {
      throw tooLarge()
    }
    if (count.ended && count.bytes < file.size) {
      throw new AttachmentsError("INVALID_INPUT", exactly)
    }
    throw error
  }
  return new Response(null, { status: 204 })
}

/** The one byte range a `Range` header asks for, `"all"` for none or several, or `null` when it's past the end. */
export function parseRange(header: string | null, size: number): StorageRange | "all" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (match[1] === "" && match[2] === "")) {
    return "all"
  }
  const [, from = "", to = ""] = match
  if (from === "") {
    const suffix = Number(to)
    return suffix === 0 ? null : { suffix: Math.min(suffix, size) }
  }
  const offset = Number(from)
  if (offset >= size) {
    return null
  }
  if (to === "") {
    return { offset }
  }
  const end = Number(to)
  return end < offset ? "all" : { offset, length: Math.min(end, size - 1) - offset + 1 }
}

/** How an address asks for a file: as a download rather than a page, and an image at a width. */
interface DownloadQuery {
  download: boolean
  /** Pixels, or `null` for the original. */
  width: number | null
}

/** Reads `download` and `width`. Other fields are left alone, since what passes a link on may add its own. */
function readQuery(query: URLSearchParams): DownloadQuery {
  const download = query.get("download") ?? "false"
  if (download !== "true" && download !== "false") {
    throw new AttachmentsError("INVALID_INPUT", "Send `download` as `true` or `false`.")
  }
  const width = query.has("width") ? Number(query.get("width")) : null
  if (width !== null && !(width > 0 && Number.isFinite(width))) {
    throw new AttachmentsError("INVALID_INPUT", "Send `width` as a number of pixels above 0.")
  }
  return { download: download === "true", width }
}

/** An etag as `If-None-Match` sends it, without quotes or a weak marker. */
function bareEtag(header: string | null): string | undefined {
  const first = header?.split(",")[0]?.trim()
  return first ? first.replace(/^W\//, "").replace(/^"|"$/g, "") : undefined
}

/**
 * How the request may download the file: by a valid signed URL, until the second it expires, or as someone who can see
 * it, with access the request carries, such as a share link, counted too. A signed URL that expired or doesn't match
 * falls back to the request's own access, so a page left open past its URLs' expiry still works for someone signed in.
 */
async function downloadAccess(
  config: Config,
  context: RouteContext,
  file: AttachmentFile
): Promise<{ signedUntil: number } | "request" | null> {
  const query = context.url.searchParams
  const token = query.get("token")
  const expires = Number(query.get("expires"))
  if (token !== null && config.signer && (await config.signer.verify(file.id, expires, token, context.now.getTime()))) {
    return { signedUntil: expires }
  }
  const [allowed] = await canSeeFiles(context, await context.getActor(), [file], context.request)
  return allowed === true ? "request" : null
}

/**
 * The headers every download carries, for caching and so a file can't act on the app's origin. `etag` is the version
 * confirmed at upload, or a preview's.
 */
function downloadHeaders(
  file: AttachmentFile,
  etag: string,
  { download }: DownloadQuery,
  access: { signedUntil: number } | "request",
  now: Date
): Headers {
  const inline = isInline(file.contentType) && !download
  const signedFor = access === "request" ? 0 : Math.max(0, Math.floor(access.signedUntil - now.getTime() / 1000))
  const headers = new Headers({
    "content-type": file.contentType,
    "content-disposition": contentDisposition(file.name, inline),
    "x-content-type-options": "nosniff",
    // A signed URL works until it expires, so the browser keeps the file until then. Otherwise it asks again each time,
    // with the etag, so a file the person can no longer see, such as after signing out, isn't served from its cache.
    "cache-control": signedFor > 0 ? `private, max-age=${signedFor}` : "private, no-cache",
    etag: `"${etag}"`,
    "last-modified": (file.uploadedAt ?? file.createdAt).toUTCString(),
    "accept-ranges": "bytes"
  })
  if (file.contentType !== "application/pdf") {
    headers.set("content-security-policy", "sandbox")
  }
  return headers
}

/** Snaps a width up to the next one previews are made at. */
function snapWidth(widths: readonly number[], asked: number): number {
  return widths.find((width) => width >= asked) ?? (widths.at(-1) as number)
}

/**
 * Serves a file, part of it, a preview, or 304 when the browser has it. Only the bytes confirmed at upload are served:
 * the 304 comes from the row, and storage is read on condition its etag still matches.
 */
export async function download(config: Config, context: RouteContext): Promise<Response> {
  const { request, params, db } = context
  const query = readQuery(context.url.searchParams)
  const file = await db.findOne<AttachmentFile>({ model: fileModel, where: [{ field: "id", value: params.fileId }] })
  if (!file || file.status !== "ready") {
    throw notFound()
  }
  const access = await downloadAccess(config, context, file)
  if (!access) {
    throw (await context.getActor()) ? notFound() : new AttachmentsError("UNAUTHENTICATED", "Sign in to see this file.")
  }
  const confirmed = file.etag ?? undefined
  const cached = bareEtag(request.headers.get("if-none-match"))
  const head = request.method === "HEAD"
  if (config.previews && previewTypes.has(file.contentType) && query.width !== null) {
    const snapped = snapWidth(config.previews.widths, query.width)
    const headers = downloadHeaders(file, `${file.etag}-w${snapped}`, query, access, context.now)
    headers.delete("accept-ranges")
    if (cached === `${file.etag}-w${snapped}`) {
      return new Response(null, { status: 304, headers })
    }
    const object = head
      ? await config.storage.head(file.storageKey)
      : await config.storage.get(file.storageKey, { etagMatches: confirmed })
    if (!object) {
      throw notFound()
    }
    if (object.etag !== file.etag) {
      throw changed()
    }
    if (!hasBody(object)) {
      // A preview's type and length are known only once it's made, so `HEAD` leaves them out.
      headers.delete("content-type")
      return new Response(null, { status: 200, headers })
    }
    const preview = await config.previews.transform({ file, object, width: snapped, request })
    for (const name of ["content-type", "content-length"]) {
      const value = preview.headers.get(name)
      if (value) {
        headers.set(name, value)
      } else {
        headers.delete(name)
      }
    }
    return new Response(preview.body, { status: preview.status, headers })
  }
  const range = parseRange(request.headers.get("range"), file.size)
  if (range === null) {
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${file.size}`, "x-content-type-options": "nosniff" }
    })
  }
  const headers = downloadHeaders(file, file.etag ?? "", query, access, context.now)
  if (cached !== undefined && cached === file.etag) {
    return new Response(null, { status: 304, headers })
  }
  const object = head
    ? await config.storage.head(file.storageKey)
    : await config.storage.get(file.storageKey, {
        range: range === "all" ? undefined : range,
        etagMatches: confirmed
      })
  if (!object) {
    throw notFound()
  }
  if (object.etag !== file.etag) {
    throw changed()
  }
  const part = hasBody(object) ? (object as StoredBody).range : undefined
  if (part && range !== "all") {
    headers.set("content-length", String(part.length))
    headers.set("content-range", `bytes ${part.offset}-${part.offset + part.length - 1}/${object.size}`)
    return new Response((object as StoredBody).body, { status: 206, headers })
  }
  headers.set("content-length", String(object.size))
  return new Response(hasBody(object) ? object.body : null, { status: 200, headers })
}
