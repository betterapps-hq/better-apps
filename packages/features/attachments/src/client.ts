import {
  refresh as refreshQueries,
  queryClientFor,
  project,
  reload,
  replaceData,
  onFeatureReset,
  forget
} from "@better-apps/query"
import type { BetterApp } from "better-apps"
import {
  BetterAppsClientError,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type Serialized
} from "better-apps/client"
import type { ClientAttachmentEvent } from "./feature"
import { allowsType, cleanContentType, tooLargeMessage } from "./files"
import type {
  AttachInput,
  DetachInput,
  ReorderInput,
  FileInput,
  AttachmentsOptions,
  AttachmentsTypes,
  TypesOf,
  UploadTarget
} from "./options"
import type { AttachedFile, FileInfo } from "./present"
import { attachmentReads } from "./queries"
import type { AttachmentSettings, AttachResult } from "./records"
import type { CompleteUploadResult, CreateUploadResult, UploadRequest } from "./uploads"

export type { ClientAttachmentEvent } from "./feature"
export type { AttachmentsOptions, AttachmentsTypes, TypesOf, UploadTarget } from "./options"
export type { AttachedFile, FileInfo, FileOwner } from "./present"
export type { AttachmentSettings } from "./records"

type AttachmentsFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "attachments" }> : never

/** The attachments types of an app, from `typeof app`. */
export type AppAttachmentsTypes<App> =
  AttachmentsFeatureOf<App> extends { options: infer Options extends AttachmentsOptions }
    ? TypesOf<Options>
    : AttachmentsTypes

/** Which record files are on. */
export interface Subject<SubjectType extends string = string> {
  subjectType: SubjectType
  subjectId: string
}

/** Where a load stands. `error` holds the client error when it failed. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** A record's files, in order, with this tab's changes the server hasn't confirmed yet. */
export interface SubjectFiles {
  files: AttachedFile[]
  state: LoadState
  error: Error | null
  /** Files this tab is taking off, still waiting for the server. */
  pending: readonly string[]
}

/**
 * Where an upload stands: sending its bytes, `finishing` while the server checks them, `done`, or stopped by an `error`
 * or a `cancel`.
 */
export type UploadState = "uploading" | "finishing" | "done" | "error" | "cancelled"

/** One upload from this tab. */
export interface Upload {
  id: string
  name: string
  contentType: string
  /** How many bytes it has. */
  size: number
  /** Bytes sent so far. */
  loaded: number
  state: UploadState
  error: Error | null
  /** The file, once the server has it. */
  file: FileInfo | null
  target: UploadTarget
}

/**
 * An upload the server is ready for, from `prepareUpload`: the pending file, and where to send its bytes. An upload
 * engine such as UploadCN sends them, then passes this to `finishUpload`.
 */
export interface PreparedUpload {
  file: FileInfo
  /** A `PUT` with these headers, straight to storage when it signs uploads, or to the app's upload route. */
  upload: UploadRequest
  target: UploadTarget
}

/** Everything the store holds. */
export interface AttachmentsState {
  subjects: Readonly<Record<string, SubjectFiles>>
  uploads: Readonly<Record<string, Upload>>
  /** Limits by subject type, with `""` for files on their own, from `loadSettings`. */
  settings: Readonly<Record<string, AttachmentSettings>>
}

/** A store snapshot as JSON carries it, for server rendering. */
export type DehydratedAttachments = Serialized<Pick<AttachmentsState, "subjects" | "settings">>

/** What a transport sends: one `PUT` of a file's bytes. */
export interface TransportRequest {
  url: string
  method: "PUT"
  headers: Record<string, string>
  body: Blob
  signal: AbortSignal
  /** Called as bytes go out, with how many have. */
  onProgress(loaded: number): void
}

/** Sends an upload's bytes and resolves with the response's status. */
export type UploadTransport = (request: TransportRequest) => Promise<{ status: number }>

/** Options for `createAttachmentsClient`. */
export interface AttachmentsClientOptions {
  /** How bytes are sent. `XMLHttpRequest` where there is one, for progress, and `fetch` elsewhere. */
  transport?: UploadTransport | undefined
}

/** Keys a record's files. */
export function subjectKey(subjectType: string, subjectId: string): string {
  return JSON.stringify([subjectType, subjectId])
}

/**
 * A file's `url` for downloading it rather than showing it, or for a preview of an image at a width in pixels, which an
 * app with `previews` makes.
 */
export function fileUrl(url: string, { download, width }: { download?: boolean; width?: number }): string {
  const query = new URLSearchParams({
    ...(download === undefined ? {} : { download: String(download) }),
    ...(width === undefined ? {} : { width: String(width) })
  }).toString()
  return query === "" ? url : `${url}${url.includes("?") ? "&" : "?"}${query}`
}

// Headers a browser sets itself and refuses to have set.
const fileStatus = (status: "pending" | "error") => (status === "pending" ? "loading" : "error")
const unsafeHeaders = new Set(["content-length", "host", "connection"])

const aborted = () => new BetterAppsClientError("ABORTED", "The upload was cancelled.", { status: 0 })

function sendWithXhr(request: TransportRequest): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(request.method, request.url)
    for (const [name, value] of Object.entries(request.headers)) {
      if (!unsafeHeaders.has(name.toLowerCase())) {
        xhr.setRequestHeader(name, value)
      }
    }
    xhr.upload.addEventListener("progress", (event) => request.onProgress(event.loaded))
    xhr.addEventListener("load", () => resolve({ status: xhr.status }))
    xhr.addEventListener("error", () =>
      reject(new BetterAppsClientError("NETWORK_ERROR", "The file couldn't be sent.", { status: 0 }))
    )
    xhr.addEventListener("abort", () => reject(aborted()))
    request.signal.addEventListener("abort", () => xhr.abort(), { once: true })
    xhr.send(request.body)
  })
}

async function sendWithFetch(request: TransportRequest): Promise<{ status: number }> {
  const headers = Object.fromEntries(
    Object.entries(request.headers).filter(([name]) => !unsafeHeaders.has(name.toLowerCase()))
  )
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal
    })
    request.onProgress(request.body.size)
    return { status: response.status }
  } catch (error) {
    if (request.signal.aborted) {
      throw aborted()
    }
    throw new BetterAppsClientError("NETWORK_ERROR", "The file couldn't be sent.", { status: 0, cause: error })
  }
}

const defaultTransport: UploadTransport = (request) =>
  typeof XMLHttpRequest === "undefined" ? sendWithFetch(request) : sendWithXhr(request)

/** A record's files in the server's order: by position, then when they were attached, then attachment id. */
function inServerOrder(files: readonly AttachedFile[]): AttachedFile[] {
  return [...files].sort(
    (a, b) =>
      a.position - b.position ||
      a.attachedAt.getTime() - b.attachedAt.getTime() ||
      (a.attachmentId < b.attachmentId ? -1 : 1)
  )
}

/**
 * A record's files in the order a reorder asked for, numbered from 0, with any it didn't name after them in the order
 * given. With no order, the files as given.
 */
function inOrder(files: AttachedFile[], order: readonly string[] | undefined): AttachedFile[] {
  if (!order) {
    return files
  }
  const rank = new Map(order.map((id, index) => [id, index]))
  const at = (file: AttachedFile, index: number) => rank.get(file.id) ?? order.length + index
  return files
    .map((file, index) => ({ file, rank: at(file, index) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ file }, position) => ({ ...file, position }))
}

/** Dates arrive as ISO strings; the store keeps `Date`s. */
function reviveFile<File extends FileInfo>(file: Serialized<File> | File): File {
  const date = (value: unknown) => (value === null || value === undefined ? null : new Date(value as string))
  const revived = {
    ...(file as object),
    createdAt: new Date((file as { createdAt: string }).createdAt),
    uploadedAt: date((file as { uploadedAt: unknown }).uploadedAt),
    expiresAt: date((file as { expiresAt: unknown }).expiresAt),
    urlExpiresAt: date((file as { urlExpiresAt: unknown }).urlExpiresAt)
  } as Record<string, unknown>
  if ("attachedAt" in (file as object)) {
    revived.attachedAt = new Date((file as { attachedAt: string }).attachedAt)
  }
  return revived as File
}

const clients = new WeakMap<object, AttachmentsClient>()

/**
 * Creates the attachments store for a Better Apps client. Pass `typeof app` as the client's type to get the app's
 * subject types. Each Better Apps client has one store, so calling this again with the same client, as the React hooks
 * do, returns the store already made.
 *
 * The store holds what the signed-in person could see. When someone else signs in without a page load, call `reset()`
 * or create a new Better Apps client.
 */
export function createAttachmentsClient<App = BetterApp>(
  client: BetterAppsClient<App>,
  options: AttachmentsClientOptions = {}
) {
  let attachments = clients.get(queryClientFor(client))
  if (!attachments) {
    attachments = createAttachmentsClientFor(client, (client as BetterAppsClient).$call, options)
    clients.set(queryClientFor(client), attachments)
  }
  return attachments as unknown as AttachmentsClient<AppAttachmentsTypes<App>>
}

function createAttachmentsClientFor<Types extends AttachmentsTypes>(
  client: object,
  call: (feature: string, action: string, input: unknown, options: CallOptions) => Promise<unknown>,
  options: AttachmentsClientOptions
) {
  const cache = queryClientFor(client)
  const { attachmentFiles, attachmentSettings } = attachmentReads().endpoints
  const removing = new Map<string, string[]>()
  let uploads: Record<string, Upload> = {}
  const keyOf = (key: string) => {
    const [subjectType, subjectId] = JSON.parse(key) as [string, string]
    return attachmentFiles.key({ subjectType, subjectId })
  }
  const filesIn = (data: unknown) =>
    ((data ?? []) as Serialized<AttachedFile>[]).map((file) => reviveFile<AttachedFile>(file))
  const base = (key: string) => filesIn(cache.getQueryData(keyOf(key)))
  const setBase = (key: string, files: AttachedFile[]) => {
    const serialized = JSON.stringify(inServerOrder(files))
    replaceData(client, keyOf(key), JSON.parse(serialized))
  }
  const { snapshot: store, notify } = project<AttachmentsState>(client, "attachments", (entries) => {
    const subjects: Record<string, SubjectFiles> = {}
    const settings: Record<string, AttachmentSettings> = {}
    for (const {
      queryKey: [, action, input],
      state
    } of entries) {
      const { subjectType, subjectId } = input as Subject
      if (action === "getSettings" && state.data) {
        settings[subjectType ?? ""] = state.data as AttachmentSettings
      }
      if (action !== "listFiles" || (state.status === "pending" && state.fetchStatus === "idle")) {
        continue
      }
      const key = subjectKey(subjectType, subjectId)
      const pending = removing.get(key) ?? []
      const visible = filesIn(state.data).filter((file) => !pending.includes(file.id))
      subjects[key] = {
        files: inOrder(visible, reordering.get(key)?.order),
        pending,
        error: state.error,
        state: state.status === "success" ? "ready" : fileStatus(state.status)
      }
    }
    return { subjects, settings, uploads }
  })
  const transport = options.transport ?? defaultTransport
  let controller = new AbortController()
  const resetListeners = new Set<() => void>()
  const uploadControllers = new Map<string, AbortController>()
  // What the server last said about each record, in its order, kept up to date by this tab's writes once they're saved.
  // The store shows it with this tab's writes still under way on top: files being taken off are left out, and the latest
  // reorder's order is kept.
  // Each record's version goes up when a write starts and when it settles, and with every event, so an answer that went
  // out before one is dropped and loaded again.
  const versions = new Map<string, number>()
  // The order each record's reorders under way asked for, the latest last, so a load that lands meanwhile keeps it.
  const reordering = new Map<string, { order: readonly string[]; count: number }>()
  // A record's reorders go to the server one after another, so the order it keeps is the last one asked for.
  const reorderChains = new Map<string, Promise<unknown>>()
  let generation = 0
  const scoped = () => {
    const started = generation
    return () => started === generation
  }

  const run = <Output>(action: string, input: unknown) =>
    call("attachments", action, input, { signal: controller.signal }) as Promise<Output>
  const bump = (key: string) => versions.set(key, (versions.get(key) ?? 0) + 1)

  function setUpload(id: string, change: Partial<Upload>) {
    const current = uploads[id]
    if (current) {
      uploads = { ...uploads, [id]: { ...current, ...change } }
      notify()
    }
  }

  async function load(subjectType: Types["subjectType"], subjectIds: readonly string[]) {
    const current = scoped()
    await Promise.all(
      [...new Set(subjectIds)].map(async (subjectId) => {
        const subject = { subjectType, subjectId }
        try {
          await reload(client, attachmentFiles, subject)
        } catch (error) {
          if (!current()) {
            throw error
          }
          const latest = cache.getQueryCache().find({ queryKey: attachmentFiles.key(subject) })
          if (latest?.state.fetchStatus === "fetching") {
            // A write cancelled this read and started a replacement for the same subject.
            await latest.promise
          } else if (latest?.state.status !== "success") {
            throw error
          }
        }
      })
    )
  }

  function reloadAfterWrite(subjectType: Types["subjectType"], subjectId: string) {
    const queryKey = attachmentFiles.key({ subjectType, subjectId })
    void cache.cancelQueries({ queryKey, exact: true })
    return load(subjectType, [subjectId]).catch(() => undefined)
  }

  function patchAfterWrite(
    subjectType: Types["subjectType"],
    subjectId: string,
    patch: (files: AttachedFile[]) => AttachedFile[]
  ) {
    const key = subjectKey(subjectType, subjectId)
    const list = cache.getQueryData(keyOf(key))
    // A write returns only the changed files. Patch a complete list or read it from the server.
    if (list === undefined) {
      return reloadAfterWrite(subjectType, subjectId)
    }
    setBase(key, patch(filesIn(list)))
  }

  function loadSettings(subjectType?: Types["subjectType"]): Promise<AttachmentSettings> {
    return reload(client, attachmentSettings, subjectType === undefined ? {} : { subjectType })
  }

  function checkLocally(target: UploadTarget, contentType: string, size: number) {
    const settings = store.getSnapshot().settings[target.subjectType ?? ""]
    if (!settings) {
      return
    }
    if (!allowsType(settings.contentTypes, contentType)) {
      throw new BetterAppsClientError("INVALID_INPUT", `Files of type ${contentType} aren't allowed here.`, {
        status: 400
      })
    }
    if (size > settings.maxSize) {
      throw new BetterAppsClientError("PAYLOAD_TOO_LARGE", tooLargeMessage(settings.maxSize), { status: 413 })
    }
  }

  /**
   * The first step of an upload, for an engine that sends the bytes itself, such as UploadCN's: checks the file against
   * the loaded limits and asks the server where to send it. Send the bytes as `upload` says, then call `finishUpload`.
   * `reset` cancels it, as it does every call under way, with or without a `signal`.
   */
  async function prepareUpload(
    file: Blob & { name?: string },
    target: UploadTarget<Types["subjectType"]>,
    { name = file.name ?? "file", signal }: { name?: string; signal?: AbortSignal } = {}
  ): Promise<PreparedUpload> {
    const contentType = cleanContentType(file.type) ?? "application/octet-stream"
    checkLocally(target, contentType, file.size)
    const { subjectType, subjectId } = target
    const owner = "owner" in target ? target.owner : undefined
    // So an upload the previous person started never goes on as the next one's.
    const created = await (call(
      "attachments",
      "createUpload",
      { subjectType, subjectId, owner, name, contentType, size: file.size },
      { signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal }
    ) as Promise<Serialized<CreateUploadResult>>)
    const upload = { ...created.upload, expiresAt: new Date(created.upload.expiresAt) }
    return { file: reviveFile<FileInfo>(created.file), upload, target }
  }

  /**
   * The last step of an upload: has the server check the bytes and mark the file ready. An upload onto a record adds the
   * file to the record's list. It needs only the prepared file's id and target, so an engine that keeps them between
   * attempts, such as in UploadCN's resume state, can finish without the rest.
   */
  async function finishUpload(
    prepared: Pick<PreparedUpload, "target"> & { file: Pick<FileInfo, "id"> },
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<FileInfo> {
    const current = scoped()
    const { subjectType, subjectId } = prepared.target
    const key = subjectType !== undefined && subjectId !== undefined ? subjectKey(subjectType, subjectId) : null
    const started = key === null ? 0 : (versions.get(key) ?? 0)
    const completed = await (call("attachments", "completeUpload", { fileId: prepared.file.id }, { signal }) as Promise<
      Serialized<CompleteUploadResult>
    >)
    if (current() && completed.attachment && key !== null && subjectType !== undefined && subjectId !== undefined) {
      const changed = (versions.get(key) ?? 0) !== started
      bump(key)
      if (changed) {
        await reloadAfterWrite(subjectType, subjectId)
      } else {
        // At the place the server saved it, so the server's order shows whichever answer lands first.
        const attached = reviveFile<AttachedFile>(completed.attachment)
        await patchAfterWrite(subjectType, subjectId, (files) => [
          ...files.filter((item) => item.id !== attached.id),
          attached
        ])
        notify()
      }
    }
    if (current()) {
      const keys =
        subjectType !== undefined && subjectId !== undefined
          ? [
              ["attachments", "getFile"],
              ["attachments", "listOwnFiles"]
            ]
          : [
              ["attachments", "listOwnFiles"],
              ["attachments", "getFile"]
            ]
      await refreshQueries(client, keys)
    }
    return reviveFile<FileInfo>(completed.file)
  }

  /**
   * Starts uploading a file and returns its id in `uploads` at once, with `done` for the outcome. See `upload`.
   */
  function startUpload(
    file: Blob & { name?: string },
    target: UploadTarget<Types["subjectType"]>,
    { name = file.name ?? "file" }: { name?: string } = {}
  ): { id: string; done: Promise<FileInfo> } {
    const id = crypto.randomUUID()
    const done = sendUpload(id, file, target, name)
    // Callers that only watch the store still see the failure there.
    done.catch(() => undefined)
    return { id, done }
  }

  /**
   * Uploads a file: asks the server where to send it, sends the bytes with progress, and has the server check them. An
   * upload onto a record adds the file to the record's list. Resolves with the file, and rejects when it fails or is
   * cancelled, with the upload's `state` saying which.
   */
  async function upload(
    file: Blob & { name?: string },
    target: UploadTarget<Types["subjectType"]>,
    options: { name?: string } = {}
  ): Promise<FileInfo> {
    return startUpload(file, target, options).done
  }

  async function sendUpload(
    id: string,
    file: Blob & { name?: string },
    target: UploadTarget,
    name: string
  ): Promise<FileInfo> {
    const contentType = cleanContentType(file.type) ?? "application/octet-stream"
    const current = scoped()
    const entry: Upload = {
      id,
      name,
      contentType,
      size: file.size,
      loaded: 0,
      state: "uploading",
      error: null,
      file: null,
      target
    }
    uploads = { ...uploads, [id]: entry }
    notify()
    const own = new AbortController()
    uploadControllers.set(id, own)
    const signal = AbortSignal.any([own.signal, controller.signal])
    try {
      const prepared = await prepareUpload(file, target, { name, signal })
      setUpload(id, { file: prepared.file })
      const sent = await transport({
        url: prepared.upload.url,
        method: "PUT",
        headers: prepared.upload.headers,
        body: file,
        signal,
        onProgress: (loaded) => setUpload(id, { loaded })
      })
      if (sent.status < 200 || sent.status >= 300) {
        throw new BetterAppsClientError("UPLOAD_FAILED", "The file couldn't be stored. Try again.", {
          status: sent.status
        })
      }
      setUpload(id, { state: "finishing", loaded: file.size })
      const ready = await finishUpload(prepared, { signal })
      setUpload(id, { state: "done", file: ready })
      return ready
    } catch (error) {
      const cancelled = signal.aborted || (error instanceof BetterAppsClientError && error.code === "ABORTED")
      setUpload(id, { state: cancelled ? "cancelled" : "error", error: cancelled ? null : (error as Error) })
      // A cancelled upload the server knows of is deleted, so its row and any bytes don't wait for the sweep.
      const fileId = store.getSnapshot().uploads[id]?.file?.id
      if (cancelled && fileId && current()) {
        untilRemoved(run("deleteFile", { fileId })).catch(() => undefined)
      }
      throw cancelled ? aborted() : error
    } finally {
      uploadControllers.delete(id)
    }
  }

  /** Stops an upload under way. */
  function cancel(uploadId: string) {
    uploadControllers.get(uploadId)?.abort()
  }

  /** Forgets finished, failed or cancelled uploads, such as once a composer is cleared. */
  function dismiss(uploadIds: readonly string[]) {
    uploads = { ...uploads }
    for (const id of uploadIds) {
      if (uploads[id]?.state !== "uploading" && uploads[id]?.state !== "finishing") {
        delete uploads[id]
      }
    }
    notify()
  }

  async function attach({ subjectType, subjectId, fileIds }: AttachInput<Types["subjectType"]>) {
    const key = subjectKey(subjectType, subjectId)
    const current = scoped()
    bump(key)
    try {
      const { files } = await run<Serialized<AttachResult>>("attach", { subjectType, subjectId, fileIds })
      if (current()) {
        await refreshQueries(client, [
          ["attachments", "getFile"],
          ["attachments", "listOwnFiles"]
        ])
      }
      return files.map((file) => reviveFile<AttachedFile>(file))
    } finally {
      if (current()) {
        bump(key)
        await reloadAfterWrite(subjectType, subjectId)
      }
    }
  }

  /**
   * Takes a file off a record. It goes at once, and comes back when the server refuses. One that was taken off already,
   * such as in another tab, stays off.
   */
  async function detach({ subjectType, subjectId, fileId }: DetachInput<Types["subjectType"]>) {
    const key = subjectKey(subjectType, subjectId)
    const current = scoped()
    bump(key)
    removing.set(key, [...(removing.get(key) ?? []), fileId])
    notify()
    try {
      await untilRemoved(run("detach", { subjectType, subjectId, fileId }))
      if (current()) {
        await patchAfterWrite(subjectType, subjectId, (files) => files.filter((file) => file.id !== fileId))
      }
      if (current()) {
        await refreshQueries(client, [
          ["attachments", "getFile"],
          ["attachments", "listOwnFiles"]
        ])
      }
    } finally {
      if (current()) {
        const pending = removing.get(key) ?? []
        pending.splice(pending.indexOf(fileId), 1)
        if (!pending.length) {
          removing.delete(key)
        }
        bump(key)
        notify()
      }
    }
  }
  async function reorder({ subjectType, subjectId, fileIds }: ReorderInput<Types["subjectType"]>) {
    const key = subjectKey(subjectType, subjectId)
    const current = scoped()
    reordering.set(key, { order: [...fileIds], count: (reordering.get(key)?.count ?? 0) + 1 })
    const settle = () => {
      const left = (reordering.get(key)?.count ?? 1) - 1
      if (left > 0) {
        reordering.set(key, { order: reordering.get(key)?.order ?? [], count: left })
      } else {
        reordering.delete(key)
      }
    }
    bump(key)
    notify()
    // The signal is taken now, so a reorder still waiting its turn when reset() runs never goes out as the next person.
    const { signal } = controller
    const write = (reorderChains.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => call("attachments", "reorder", { subjectType, subjectId, fileIds }, { signal }))
    reorderChains.set(key, write)
    try {
      await write
      if (current()) {
        // The server wrote every position, so its list is now in this order.
        await patchAfterWrite(subjectType, subjectId, (files) => inOrder(files, fileIds))
        if (!current()) {
          return
        }
        settle()
        bump(key)
        notify()
      }
    } catch (error) {
      // Refused, the files show in the server's last order, or a later reorder's still under way, and load again.
      if (current()) {
        settle()
        bump(key)
        notify()
        await reloadAfterWrite(subjectType, subjectId)
      }
      throw error
    } finally {
      if (reorderChains.get(key) === write) {
        reorderChains.delete(key)
      }
    }
  }

  /**
   * Deletes a file: a draft or upload of the caller's, or a file on its own, which comes off every record too. One
   * that's gone already is done.
   */
  async function deleteFile({ fileId }: FileInput) {
    const current = scoped()
    await untilRemoved(run("deleteFile", { fileId }))
    if (!current()) {
      return
    }
    // Every loaded record drops it, and loads under way, which may have read it before it went, load again.
    for (const key of Object.keys(store.getSnapshot().subjects)) {
      bump(key)
      const files = base(key)
      if (files?.some((file) => file.id === fileId)) {
        setBase(
          key,
          files.filter((file) => file.id !== fileId)
        )
        notify()
      }
    }
    await refreshQueries(client, [
      ["attachments", "listFiles"],
      ["attachments", "listOwnFiles"],
      ["attachments", "getFile", { fileId }]
    ])
  }

  /** Applies an event from `toClientEvent`, such as from a live updates feature, by loading the record again. */
  function applyEvent(event: ClientAttachmentEvent | null) {
    if (!event || event.type !== "subject.changed") {
      return
    }
    void refreshQueries(client, [
      ["attachments", "listOwnFiles"],
      ["attachments", "getFile"]
    ])
    void cache.cancelQueries({
      queryKey: attachmentFiles.key({ subjectType: event.subjectType, subjectId: event.subjectId })
    })
    bump(subjectKey(event.subjectType, event.subjectId))
    load(event.subjectType, [event.subjectId]).catch(() => undefined)
  }

  /** The loaded records and limits, for a server render to send to the browser. */
  function dehydrate(): DehydratedAttachments {
    const { subjects, settings } = store.getSnapshot()
    // Through JSON on purpose, so dates become the strings a server render sends.
    // oxlint-disable-next-line unicorn/prefer-structured-clone
    return JSON.parse(JSON.stringify({ subjects, settings })) as DehydratedAttachments
  }

  /** Takes a server render's loads. */
  function hydrate(snapshot: DehydratedAttachments) {
    for (const [type, settings] of Object.entries(snapshot.settings)) {
      cache.setQueryData(attachmentSettings.key(type ? { subjectType: type } : {}), settings)
    }
    for (const [key, subject] of Object.entries(snapshot.subjects)) {
      setBase(key, filesIn(subject.files))
    }
  }
  function reset() {
    forget(client, "attachments")
  }
  onFeatureReset(client, "attachments", () => {
    generation += 1
    controller.abort()
    controller = new AbortController()
    removing.clear()
    versions.clear()
    reordering.clear()
    reorderChains.clear()
    uploads = {}
    notify()
    for (const listener of resetListeners) {
      listener()
    }
  })

  /** Runs a function after each `reset`. Returns a function that stops it. */
  function onReset(listener: () => void) {
    resetListeners.add(listener)
    return () => void resetListeners.delete(listener)
  }

  return {
    store: { getSnapshot: store.getSnapshot, subscribe: store.subscribe },
    load,
    loadSettings,
    upload,
    startUpload,
    prepareUpload,
    finishUpload,
    cancel,
    dismiss,
    attach,
    detach,
    reorder,
    deleteFile,
    applyEvent,
    dehydrate,
    hydrate,
    reset,
    onReset
  }
}

/** The attachments client of a Better Apps client, from `createAttachmentsClient`. */
export type AttachmentsClient<Types extends AttachmentsTypes = AttachmentsTypes> = ReturnType<
  typeof createAttachmentsClientFor<Types>
>
