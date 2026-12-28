import type { ActionContext, Actor, DatabaseAdapter, SubjectRef, Subjects } from "better-apps"
import { AttachmentsError } from "./errors.js"
import type { attachmentEvents } from "./events.js"
import { attachmentModel, type Attachment, type AttachmentFile } from "./schema.js"

/**
 * What the actions receive. A `trusted` call's reads and removals skip access checks, but it can't upload, since a file
 * is always someone's.
 */
export type Context = ActionContext<unknown, typeof attachmentEvents>

/** What access checks read: the database and the app's subjects. */
export type Reader = { db: DatabaseAdapter; subjects: Subjects }

/** How many ids one `in` list holds, under D1's limit of 100 bound parameters. */
export const chunkSize = 90

/** Splits ids into lists of at most `chunkSize`. */
export function chunks<Item>(items: readonly Item[], size = chunkSize): Item[][] {
  const lists: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    lists.push(items.slice(start, start + size))
  }
  return lists
}

/** The organization that owns a subject, or `""` when the app has none. */
export async function orgOf(subjects: Subjects, ref: SubjectRef, actor: Actor | null): Promise<string> {
  return (await subjects.getOrgId(ref, actor)) ?? ""
}

/** The organizations that own many subjects, in order, with one lookup per subject type. */
export async function orgsOf(subjects: Subjects, refs: readonly SubjectRef[], actor: Actor | null): Promise<string[]> {
  return (await subjects.getOrgIds(refs, actor)).map((orgId) => orgId ?? "")
}

/**
 * Which records someone can see: a signed-out visitor sees public ones, anyone else what `canView` allows. With the
 * request they made, access it carries, such as a share link, counts too, so reads pass it. A write only does to say
 * whether something it refuses is there.
 */
export async function canSeeRecords(
  subjects: Subjects,
  actor: Actor | null,
  refs: readonly SubjectRef[],
  request: Request | null = null
): Promise<boolean[]> {
  return subjects.canViewMany(refs.map(({ subjectType, subjectId }) => ({ subjectType, subjectId, actor, request })))
}

/**
 * How much of something a caller gets to see: all of it, or what the public does, which is it without the ids of users.
 * Visitors get that, and so do people whom only their request lets in, such as with a share link. `null` is nothing.
 */
export type Sight = "full" | "public" | null

/** How much a caller sees of some things, from a check that counts the request's own access only when it's given one. */
async function sightOf(
  { actor, request, trusted }: Context,
  count: number,
  canSee: (request: Request | null) => Promise<boolean[]>
): Promise<Sight[]> {
  if (trusted) {
    return Array.from({ length: count }, () => "full" as const)
  }
  const known = await canSee(null)
  const reached = request && known.includes(false) ? await canSee(request) : known
  return known.map((sees, index) => {
    if (sees && actor) {
      return "full"
    }
    return sees || reached[index] === true ? "public" : null
  })
}

/** How much a caller sees of the files on some records. */
export const sightOfRecords = async (context: Context, refs: readonly SubjectRef[]): Promise<Sight[]> =>
  sightOf(context, refs.length, async (request) => canSeeRecords(context.subjects, context.actor, refs, request))

/** The signed-in user, or `UNAUTHENTICATED`. */
export function requireActor(context: Context, message: string): Actor {
  if (!context.actor) {
    throw new AttachmentsError("UNAUTHENTICATED", message)
  }
  return context.actor
}

/** The `owner` of a file a person keeps on its own. */
export const userOwner = (userId: string): string => `user:${userId}`

/** The `owner` of a file an organization keeps on its own. */
export const orgOwner = (orgId: string): string => `org:${orgId}`

/** Whether an organization keeps a file on its own, so everyone there sees it. */
export const isOrgFile = ({ owner, orgId }: Pick<AttachmentFile, "owner" | "orgId">): boolean =>
  orgId !== "" && owner === orgOwner(orgId)

/** Whether someone owns a file kept on its own: it's theirs, or their organization's. */
export function ownsFile(actor: Actor, file: AttachmentFile): boolean {
  return (
    file.owner === userOwner(actor.userId) ||
    (actor.orgId !== null && actor.orgId !== "" && file.owner === orgOwner(actor.orgId))
  )
}

/**
 * Whether a user can put a file kept on its own on a record in an organization: their own files go on records in any
 * organization, and anyone else's, an organization's included, only on records in the organization the file is in. A
 * file in no organization goes only where its owner puts it. `null` is trusted server code acting for no one.
 */
export function canPlaceIn(userId: string | null, file: AttachmentFile, orgId: string): boolean {
  return (file.orgId !== "" && file.orgId === orgId) || (userId !== null && file.owner === userOwner(userId))
}

/** Whether a file is a draft or an upload under way: nothing keeps it yet. */
export function isUnkept(file: AttachmentFile): boolean {
  return file.owner === null && file.expiresAt !== null
}

/** The attachments of some files, at most 90 files a query. */
export async function attachmentsOfFiles(db: DatabaseAdapter, fileIds: readonly string[]): Promise<Attachment[]> {
  const lists = await Promise.all(
    chunks([...new Set(fileIds)]).map(async (list) =>
      db.findMany<Attachment>({ model: attachmentModel, where: [{ field: "fileId", operator: "in", value: list }] })
    )
  )
  return lists.flat()
}

/**
 * Which files someone can see: a draft or an upload under way only its uploader, a file kept on its own its owner,
 * and any file whoever can see a record it's on, in the organization the record is in now. `null` is a signed-out
 * visitor, who sees files on public records. Pass the request for a read, so access it carries counts too. Files
 * being deleted are never seen.
 */
export async function canSeeFiles(
  reader: Reader,
  actor: Actor | null,
  files: readonly AttachmentFile[],
  request: Request | null = null
): Promise<boolean[]> {
  const allowed = files.map((file) => {
    if (file.status === "deleted") {
      return false
    }
    if (actor && file.createdBy === actor.userId && (file.status === "pending" || isUnkept(file))) {
      return true
    }
    return actor !== null && file.status === "ready" && file.owner !== null && ownsFile(actor, file)
  })
  const rest = files.filter((file, index) => !allowed[index] && file.status === "ready")
  if (rest.length === 0) {
    return allowed
  }
  const links = await attachmentsOfFiles(
    reader.db,
    rest.map((file) => file.id)
  )
  if (links.length === 0) {
    return allowed
  }
  const [orgIds, visible] = await Promise.all([
    orgsOf(reader.subjects, links, actor),
    canSeeRecords(reader.subjects, actor, links, request)
  ])
  const seen = new Set(
    links.filter((link, index) => visible[index] && orgIds[index] === link.orgId).map((link) => link.fileId)
  )
  return files.map((file, index) => allowed[index] === true || seen.has(file.id))
}

/**
 * Whether only some people in its organization see a file: everyone there sees one the organization keeps, and any other
 * only once it's on a record there that isn't restricted.
 */
export async function isFileRestricted({ db, subjects }: Reader, file: AttachmentFile): Promise<boolean> {
  if (file.status !== "ready") {
    return true
  }
  if (isOrgFile(file)) {
    return false
  }
  const links = (await attachmentsOfFiles(db, [file.id])).filter(({ orgId }) => orgId === file.orgId)
  const answers = await Promise.all(
    links.map(async ({ subjectType, subjectId }) => subjects.isRestricted({ subjectType, subjectId }))
  )
  return !answers.includes(false)
}

/** How much a caller sees of one file. */
export async function sightOfFile(context: Context, file: AttachmentFile): Promise<Sight> {
  const [sight] = await sightOf(context, 1, async (request) => canSeeFiles(context, context.actor, [file], request))
  return sight ?? null
}
