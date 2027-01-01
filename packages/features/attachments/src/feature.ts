import {
  type ManagedFeature,
  type BetterAppsFeature,
  type DeploymentProvider,
  defineRoute,
  largestPage,
  maxIdLength,
  setupFeature,
  type Actor,
  type BetterAppsEvent,
  type EventHandlers,
  type StandardSchemaV1,
  type SubjectContext,
  type SubjectDefinition
} from "better-apps"
import { z } from "zod"
import { canSeeFiles, isFileRestricted, orgOf, type Context } from "./access.js"
import {
  cleanUp,
  commentHandlers,
  moveSubject,
  removeSubject,
  moveUser,
  removeUser,
  sweep,
  type SweepResult
} from "./cleanup.js"
import { limits, resolve, type Config } from "./config.js"
import { attachmentEvents, type AttachmentsEventData } from "./events.js"
import { attachmentsHttp } from "./http.js"
import { measured } from "./measured.js"
import type {
  AttachInput,
  AttachmentsOptions,
  AttachmentSubject,
  CreateUploadInput,
  DetachInput,
  FileInput,
  ListFilesInput,
  ListOwnFilesInput,
  ReorderInput,
  SettingsInput,
  TypesOf
} from "./options.js"
import {
  attach,
  deleteFile,
  detach,
  getFile,
  getSettings,
  listFiles,
  listOwnFiles,
  reorder,
  type AttachmentSettings,
  type AttachResult,
  type GetFileResult,
  type ListFilesResult,
  type ListOwnFilesResult
} from "./records.js"
import { filesById, type BulkStep } from "./removals.js"
import { download, upload } from "./routes.js"
import { attachmentsSchema, fileSubjectType } from "./schema.js"
import { completeUpload, createUpload, type CompleteUploadResult, type CreateUploadResult } from "./uploads.js"

const { defineAction, defineFeature } = setupFeature({ events: attachmentEvents })

/**
 * A change to a record's files a viewer's browser may see, from `toClientEvent`. Files change rarely, so every change
 * is one kind of event, and the browser loads the record's files again.
 */
export interface ClientAttachmentEvent {
  id: string
  type: "subject.changed"
  subjectType: string
  subjectId: string
}

const subjectType = z.string().min(1).max(maxIdLength)
const subjectId = z.string().min(1).max(maxIdLength)
const fileId = z.string().min(1).max(maxIdLength)
const userId = z.string().min(1).max(maxIdLength)
const record = z.strictObject({ subjectType, subjectId })

interface Inputs {
  createUpload: z.ZodType<CreateUploadInput, CreateUploadInput>
  file: z.ZodType<FileInput, FileInput>
  attach: z.ZodType<AttachInput, AttachInput>
  detach: z.ZodType<DetachInput, DetachInput>
  reorder: z.ZodType<ReorderInput, ReorderInput>
  listFiles: z.ZodType<ListFilesInput, ListFilesInput>
  listOwnFiles: z.ZodType<ListOwnFilesInput, ListOwnFilesInput>
  settings: z.ZodType<SettingsInput, SettingsInput>
  record: z.ZodType<AttachmentSubject, AttachmentSubject>
  moveSubject: z.ZodType<AttachmentSubject & { toOrgId: string | null }>
  removeUser: z.ZodType<{ userId: string }>
  moveUser: z.ZodType<{ userId: string; toUserId: string }>
}

const inputs: Inputs = {
  // Its checks leave only the shapes of `UploadTarget`.
  createUpload: z
    .strictObject({
      name: z.string().min(1).max(limits.nameLength),
      contentType: z.string().min(1).max(255),
      size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      subjectType: subjectType.optional(),
      subjectId: subjectId.optional(),
      owner: z.enum(["user", "org"]).optional()
    })
    .refine((input) => input.subjectId === undefined || input.subjectType !== undefined, {
      message: "Name the subject type of the record.",
      path: ["subjectType"]
    })
    .refine((input) => input.owner === undefined || input.subjectType === undefined, {
      message: "Only files on their own have an owner.",
      path: ["owner"]
    }) as z.ZodType<CreateUploadInput, CreateUploadInput>,
  file: z.strictObject({ fileId }),
  attach: record.extend({ fileIds: z.array(fileId).min(1).max(limits.maxFilesLimit) }),
  detach: record.extend({ fileId }),
  reorder: record.extend({ fileIds: z.array(fileId).max(limits.maxFilesLimit) }),
  listFiles: z.strictObject({ subjectType, subjectIds: z.array(subjectId).max(limits.subjectsPerList) }),
  listOwnFiles: z.strictObject({
    owner: z.enum(["user", "org"]),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.number().int().min(1).max(largestPage).optional()
  }),
  settings: z.strictObject({ subjectType: subjectType.optional() }),
  record,
  moveSubject: record.extend({ toOrgId: z.string().max(maxIdLength).nullable() }),
  removeUser: z.strictObject({ userId }),
  moveUser: z.strictObject({ userId, toUserId: userId })
}

/** Which records an event changed, for browsers: added, removed, reordered or changed in bulk. */
const recordEvents = new Set([
  "attachment.added",
  "attachment.removed",
  "attachments.reordered",
  "subject.changed",
  "subject.moved"
])

/**
 * Turns a server event into what each viewer's browser may see: `null` for other events and for viewers who can't see
 * the record. Access is checked for all the viewers at once, with one `canViewMany` call.
 */
async function clientEvents(
  config: Config,
  context: Context,
  event: BetterAppsEvent,
  viewers: readonly (Actor | null)[]
): Promise<(ClientAttachmentEvent | null)[]> {
  const none = viewers.map(() => null)
  const data = event.data as {
    subjectType: string
    subjectId: string
    orgId?: string
    toOrgId?: string
    bulk?: boolean
  }
  if (
    event.feature !== "attachments" ||
    !recordEvents.has(event.type) ||
    data.bulk === true ||
    viewers.length === 0 ||
    !Object.hasOwn(config.subjects, data.subjectType) ||
    !context.subjects.has(data.subjectType)
  ) {
    return none
  }
  const ref = { subjectType: data.subjectType, subjectId: data.subjectId }
  // A moved record's event is for viewers in its new organization, and a change's for those in its own.
  const expected = event.type === "subject.moved" ? data.toOrgId : data.orgId
  if (expected !== undefined) {
    const orgId = await orgOf(context.subjects, ref, viewers.find((viewer) => viewer !== null) ?? null)
    if (orgId !== expected) {
      return none
    }
  }
  const visible = await context.subjects.canViewMany(viewers.map((actor) => ({ ...ref, actor })))
  return visible.map((shown) => (shown ? { id: event.id, type: "subject.changed" as const, ...ref } : null))
}

/** Who can see files, as a subject type: each check's actor sees what `canSeeFiles` allows. */
function fileSubject(): SubjectDefinition {
  const check = async (pairs: readonly { actor: Actor | null; subjectId: string }[], context: SubjectContext) => {
    const byId = await filesById(
      context.db,
      pairs.map((pair) => pair.subjectId)
    )
    return Promise.all(
      pairs.map(async ({ actor, subjectId: id }) => {
        const file = byId.get(id)
        return file !== undefined && (await canSeeFiles(context, actor, [file]))[0] === true
      })
    )
  }
  const orgIds = async (refs: readonly { subjectId: string }[], context: SubjectContext) => {
    const byId = await filesById(
      context.db,
      refs.map((ref) => ref.subjectId)
    )
    return refs.map((ref) => byId.get(ref.subjectId)?.orgId || null)
  }
  return {
    canView: async (args, context) => (await check([args], context))[0] === true,
    canViewMany: check,
    getOrgId: async (ref, context) => (await orgIds([ref], context))[0] ?? null,
    getOrgIds: orgIds,
    isRestricted: async ({ subjectId: id }, context) => {
      const file = (await filesById(context.db, [id])).get(id)
      return !file || isFileRestricted(context, file)
    },
    publicRead: async ({ subjectId: id }, context) =>
      (await check([{ actor: null, subjectId: id }], context))[0] === true
  }
}

/**
 * Files on records the app owns, or on their own. Set up the subject types files go on, such as an app's `invoice` or
 * comments' `comments.comment`, or `standalone` for files on their own; whoever can see a record sees its files.
 */
export function attachments<const Options extends Omit<AttachmentsOptions, "storage"> & { storage?: never }>(
  options: Options
): ManagedFeature<AttachmentsFeature<Omit<Options, "storage"> & Pick<AttachmentsOptions, "storage">>>
export function attachments<const Options extends AttachmentsOptions>(options: Options): AttachmentsFeature<Options>
export function attachments(
  options: AttachmentsOptions | (Omit<AttachmentsOptions, "storage"> & { storage?: never })
): BetterAppsFeature | ManagedFeature {
  if (options.storage === undefined) {
    return {
      definition: {
        id: "attachments",
        schema: attachmentsSchema,
        requires: ["storage", "sweep"],
        subjects: { [fileSubjectType]: fileSubject() },
        usesSubjects: Object.keys(options.subjects ?? {})
      },
      bind: (provider: DeploymentProvider) =>
        createFeature({ ...options, storage: provider.binding("storage") as AttachmentsOptions["storage"] })
    } satisfies ManagedFeature
  }
  return createFeature(options)
}

function createFeature<const Options extends AttachmentsOptions>(options: Options) {
  type Types = TypesOf<Options>
  const config = resolve(options)
  // `serverOnly` keeps its literal type, so the browser client leaves server-only actions out.
  const action = <Input, Output, ServerOnly extends boolean = false>(
    schema: StandardSchemaV1 | null,
    run: (config: Config, context: Context) => Promise<Output>,
    serverOnly?: ServerOnly
  ) =>
    defineAction<StandardSchemaV1<Input, Input>, Output, ServerOnly>({
      input: (schema ?? unchecked<Input>()) as StandardSchemaV1<Input, Input>,
      serverOnly,
      handler: async (context) => run(measured(config, context.measure), context)
    })
  const serverAction = <Input, Output>(
    schema: StandardSchemaV1 | null,
    run: (config: Config, context: Context) => Promise<Output>
  ) => action<Input, Output, true>(schema, run, true)
  const comments = commentHandlers(config)
  // Core answers `HEAD` with the download route.
  const contentPath = `${config.path}/files/:fileId/content`

  return defineFeature({
    id: "attachments",
    requires: ["sweep"],
    http: attachmentsHttp,
    schema: attachmentsSchema,
    subjects: { [fileSubjectType]: fileSubject() },
    usesSubjects: Object.keys(config.subjects),
    // Subscribing makes the app keep an outbox table, so attachments only subscribe when comments' records have files.
    on: comments
      ? {
          comments,
          attachments: {
            "cleanup.continued": ({ data }, context) => cleanUp(measured(config, context.measure), context, data)
          } satisfies EventHandlers<AttachmentsEventData, typeof attachmentEvents>
        }
      : undefined,
    // Declared here, since a type loses its doc comments on its way through another file.
    routes: {
      /**
       * Takes a file's bytes, in an app whose storage doesn't sign uploads.
       *
       * Send them as `createUpload`'s `upload` says, then call `completeUpload`. Sending them again before that
       * replaces them.
       * @throws INVALID_INPUT The content type isn't what `createUpload` was told, or fewer bytes arrived.
       * @throws NOT_FOUND There's no such upload, its token is wrong, or it expired or is finished.
       * @throws PAYLOAD_TOO_LARGE The body has more bytes than `createUpload` was told.
       */
      upload: defineRoute({
        path: contentPath,
        method: "PUT",
        docs: {
          params: { fileId: { description: "The file's id, from `createUpload`." } },
          headers: { "Upload-Token": { description: "The token in `upload.headers`.", required: true } },
          body: { type: "*/*", description: "The file, with the content type `createUpload` was told." },
          answers: { 204: { description: "The bytes are stored." } }
        },
        handler: async (context) => upload(measured(config, context.measure), context)
      }),
      /**
       * Downloads a file, or shows it in the browser when its type is safe to show.
       *
       * Use a file's `url`, which has `token` and `expires` when the app signs downloads. A signed address works for
       * anyone until it expires. Without a signature, the caller has to be able to see the file.
       * @throws INVALID_INPUT `download` or `width` isn't what it takes.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the file. Or a signed address stopped
       * working.
       * @throws NOT_FOUND The file doesn't exist, isn't uploaded yet, or the caller can't see it.
       * @throws CONFLICT The stored bytes changed after the upload was checked.
       */
      download: defineRoute({
        path: contentPath,
        method: "GET",
        docs: {
          params: { fileId: { description: "The file's id." } },
          query: {
            token: { description: "The signature of a signed address." },
            expires: {
              description: "When a signed address stops working, in seconds since 1970.",
              schema: z.number().int()
            },
            download: {
              description: "Whether to save the file rather than show it. `false` by default.",
              schema: z.boolean()
            },
            width: {
              description:
                "The width to show an image at, in pixels, rounded up to the next one the app makes previews at. Without previews, and for a file that isn't an image, the original comes back.",
              schema: z.number().positive()
            }
          },
          headers: {
            Range: { description: "One range of bytes, such as `bytes=0-1023`. Previews ignore it." },
            "If-None-Match": { description: "The `ETag` of the copy the browser has." }
          },
          answers: {
            200: {
              description: "The file, or an image's preview.",
              headers: {
                "Content-Disposition": "Whether to show or save it, with the file's name.",
                ETag: "The version of the bytes."
              },
              body: { type: "*/*" }
            },
            206: {
              description: "The range of bytes that was asked for.",
              headers: {
                "Content-Range": "Which bytes these are, and how many there are, such as `bytes 0-1023/4096`."
              },
              body: { type: "*/*" }
            },
            304: { description: "The browser's copy is up to date." },
            416: {
              description: "The range starts past the end of the file.",
              headers: { "Content-Range": "How many bytes there are, such as `bytes */4096`." }
            }
          }
        },
        handler: async (context) => download(measured(config, context.measure), context)
      })
    },
    options,
    actions: {
      /**
       * Lists the files on several records of one kind at once, each record's in order.
       * @throws INVALID_INPUT The app takes no files on that kind of record.
       */
      listFiles: action<ListFilesInput<Types["subjectType"]>, ListFilesResult>(inputs.listFiles, listFiles),
      /**
       * Lists files that are on their own, the caller's or their organization's, the newest first.
       *
       * They may be on records too. Files uploaded onto a record aren't in it.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws INVALID_INPUT The `cursor` isn't one this call answered.
       */
      listOwnFiles: action<ListOwnFilesInput, ListOwnFilesResult>(inputs.listOwnFiles, listOwnFiles),
      /**
       * Starts an upload: makes a `pending` file, and says where to send its bytes, how, and until when.
       *
       * With a `subjectId`, the file goes on that record once the upload is finished. With only a `subjectType`, it's a
       * draft, which `attach` puts on a record later. With neither, it's a file on its own. After sending the bytes,
       * call `completeUpload`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't add files there.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app doesn't take that type of file there, or files there at all, or the caller asks
       * for an organization's file and has none.
       * @throws PAYLOAD_TOO_LARGE The file is larger than files there can be. `getSettings` says how large, in
       * `maxSize`.
       * @throws LIMIT_EXCEEDED The caller has too many files uploading or waiting to be put on a record.
       */
      createUpload: action<CreateUploadInput<Types["subjectType"]>, CreateUploadResult>(
        inputs.createUpload,
        createUpload
      ),
      /**
       * Finishes an upload once its bytes have arrived: checks them, makes the file `ready`, and puts it on the record
       * it was started for.
       *
       * Finishing it again answers the same. An upload its record no longer takes is deleted.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can no longer add files to the record.
       * @throws NOT_FOUND There's no such upload, it isn't the caller's, or it expired. Or its record is gone, or the
       * caller can no longer see it.
       * @throws CONFLICT The bytes haven't arrived. Send them, then finish it again.
       * @throws INVALID_INPUT The bytes that arrived don't have the size or content type the upload said. Send them
       * again.
       * @throws LIMIT_EXCEEDED The record has as many files as it can.
       */
      completeUpload: action<FileInput, CompleteUploadResult>(inputs.file, completeUpload),
      /**
       * Reads a file, with the address to download it from.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the file.
       * @throws NOT_FOUND The file doesn't exist, or the caller can't see it.
       */
      getFile: action<FileInput, GetFileResult>(inputs.file, getFile),
      /**
       * Deletes a draft, an unfinished upload or a file on its own, which comes off every record it's on.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The file is someone else's, or the caller can't delete their organization's files.
       * @throws NOT_FOUND The file doesn't exist, or the caller can't see it.
       * @throws CONFLICT A record keeps the file. Remove it from the record with `detach` instead.
       */
      deleteFile: action<FileInput, void>(inputs.file, deleteFile),
      /**
       * Puts drafts, and files on their own, on a record after its files.
       *
       * Files that are on it already stay where they are.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't add files to the record.
       * @throws NOT_FOUND The record or a file doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app takes no files on that kind of record, the record doesn't take that type of file, or a
       * file is on another record or can't go on records in this organization.
       * @throws PAYLOAD_TOO_LARGE A file is larger than files there can be. `getSettings` says how large, in `maxSize`.
       * @throws CONFLICT A draft expired, or was put on another record meanwhile.
       * @throws LIMIT_EXCEEDED The record can't hold that many files.
       */
      attach: action<AttachInput<Types["subjectType"]>, AttachResult>(inputs.attach, attach),
      /**
       * Takes a file off a record. The file is deleted too, unless it's one kept on its own.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't remove files from the record, or can't remove other people's.
       * @throws NOT_FOUND The file isn't on the record, or the record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app takes no files on that kind of record.
       */
      detach: action<DetachInput<Types["subjectType"]>, void>(inputs.detach, detach),
      /**
       * Puts a record's files in another order.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't add files to the record, so can't reorder them either.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app takes no files on that kind of record.
       * @throws CONFLICT `fileIds` doesn't name every file on the record, such as after one was added. List them again.
       */
      reorder: action<ReorderInput<Types["subjectType"]>, void>(inputs.reorder, reorder),
      /**
       * Reads which types of files a record of one kind takes, how large they can be, and how many it holds.
       *
       * Without a `subjectType`, it answers for files on their own.
       * @throws INVALID_INPUT The app takes no files on that kind of record, or none on their own.
       */
      getSettings: action<SettingsInput<Types["subjectType"]>, AttachmentSettings>(inputs.settings, getSettings),
      sweep: serverAction<void, SweepResult>(null, async (config, context) => sweep(config, context)),
      removeSubject: serverAction<AttachmentSubject<Types["subjectType"]>, { removed: number } & BulkStep>(
        inputs.record,
        removeSubject
      ),
      moveSubject: serverAction<
        AttachmentSubject<Types["subjectType"]> & { toOrgId: string | null },
        { moved: number } & BulkStep
      >(inputs.moveSubject, moveSubject),
      removeUser: serverAction<{ userId: string }, { removed: number } & BulkStep>(inputs.removeUser, removeUser),
      moveUser: serverAction<{ userId: string; toUserId: string }, { files: number; attachments: number }>(
        inputs.moveUser,
        moveUser
      ),
      toClientEvent: serverAction<{ event: BetterAppsEvent; viewer: Actor | null }, ClientAttachmentEvent | null>(
        null,
        async (config, context) => {
          const { event, viewer } = context.input as { event: BetterAppsEvent; viewer: Actor | null }
          const [shown] = await clientEvents(config, context, event, [viewer])
          return shown ?? null
        }
      ),
      toClientEvents: serverAction<
        { event: BetterAppsEvent; viewers: readonly (Actor | null)[] },
        (ClientAttachmentEvent | null)[]
      >(null, async (config, context) => {
        const { event, viewers } = context.input as { event: BetterAppsEvent; viewers: readonly (Actor | null)[] }
        return clientEvents(config, context, event, viewers)
      })
    }
  })
}

const unchecked = <Input>(): StandardSchemaV1<Input, Input> => ({
  "~standard": { version: 1, vendor: "better-apps", validate: (value) => ({ value: value as Input }) }
})

/** The attachments feature as `attachments()` returns it. */
export type AttachmentsFeature<Options extends AttachmentsOptions = AttachmentsOptions> = ReturnType<
  typeof createFeature<Options>
>
