import {
  BetterAppsError,
  defineAction,
  defineFeature,
  lookupProfiles,
  type BetterAppsEvent,
  type DatabaseAdapter,
  type EventContext,
  type EventHandler,
  type FeatureSchema,
  type SubjectRef,
  type UserProfile,
  type Where
} from "better-apps"
import { z } from "zod"
import { mentionsHttp } from "./http.js"
import { parseMentions, truncateText } from "./tokens.js"

/** The model of the mentions table. */
export const mentionModel = "mention"

/** One user mentioned in one record, such as a comment, as the table holds it. */
export type Mention = {
  id: string
  /** The organization the record is in now, or `""` for none. It follows the record when that moves. */
  orgId: string
  /** The user mentioned. */
  userId: string
  /** The user who wrote the mention, or `null` for an external or system author. */
  authorId: string | null
  /** The feature the record belongs to, such as `comments`. */
  feature: string
  /** The kind of record the mention is in, such as `comments.comment`. */
  subjectType: string
  subjectId: string
  /** What the record belongs to, such as its thread, for opening it and for removing a group at once. */
  groupId: string | null
  /**
   * The start of the record's text when it was written or last edited, up to 280 characters. `@[user:ID]` in it mentions
   * the user with that id, who is in `users` unless they no longer exist, and `\@[` stands for a plain `@[`.
   */
  excerpt: string | null
  createdAt: Date
}

/** A mention as `listMentions` answers it. */
export type ListedMention = Omit<Mention, "orgId"> & {
  /** The organization the record is in now, or `null` for none. */
  orgId: string | null
}

/** A mention a source adds. Its organization is the one the record is in, which mentions asks the record's subject type. */
export interface NewMention {
  userId: string
  authorId?: string | null | undefined
  subjectType: string
  subjectId: string
  groupId?: string | null | undefined
  excerpt?: string | null | undefined
  /** The default is when the event happened. */
  createdAt?: Date | undefined
}

/** What one event changes in the mentions table. */
export interface MentionChanges {
  /** Mentions to add. Adding one that exists already does nothing, so redelivered events are safe. */
  add?: readonly NewMention[] | undefined
  /** Records that changed: users they no longer mention are removed, and the rest get the new excerpt. */
  edit?:
    | readonly {
        subjectType: string
        subjectId: string
        keep: readonly string[]
        excerpt?: string | null | undefined
      }[]
    | undefined
  /** Records that moved to another organization. Their mentions go to the one each record is in now. */
  move?: readonly { subjectType: string; subjectId: string }[] | undefined
  /** Groups that moved to another organization, such as threads. Their mentions go to the one their records are in now. */
  moveGroups?: readonly string[] | undefined
  /** Records whose mentions are all removed, such as deleted comments. */
  remove?: readonly { subjectType: string; subjectId: string }[] | undefined
  /** Groups whose mentions are all removed, such as deleted threads. */
  removeGroups?: readonly string[] | undefined
  /** Users whose mentions, made or received, are all removed. */
  removeUsers?: readonly string[] | undefined
}

/** Says what an event changes in the mentions table. */
export type MentionHandler<Data = unknown> = {
  // A method, so a source may type the event's data more narrowly than `unknown`.
  handle(event: BetterAppsEvent<Data>): MentionChanges | null | undefined
}["handle"]

/**
 * A source's handlers for some of its feature's events, each with its event's data typed. It takes the type that the
 * feature exports for its events' data, such as `{ … } satisfies MentionHandlers<CommentsEventData>`.
 */
export type MentionHandlers<EventData> = {
  readonly [Type in keyof EventData]?: MentionHandler<EventData[Type]>
}

/**
 * Turns one feature's events into mentions, such as comments' `commentMentions`. Features that mention people export a
 * source, so the mentions feature never imports them.
 */
export interface MentionSource {
  /** The feature whose events it reads, such as `comments`. */
  feature: string
  /** The subject types its mentions are in, which the app or a feature must declare. */
  subjectTypes: readonly string[]
  /** Changes to the mentions table, keyed by event type. Return nothing for an event that changes none. */
  events: Readonly<Record<string, MentionHandler>>
}

/** Declares a mention source. */
export function defineMentionSource(source: MentionSource): MentionSource {
  return source
}

/** How mentions are set up in an app. */
export interface MentionsOptions {
  /** Where mentions come from, such as `commentMentions` from `@better-apps/comments`. */
  sources: readonly MentionSource[]
}

/** The input of `listMentions`. */
export interface ListMentionsInput {
  /** Where the page starts, from the page before it. */
  cursor?: string | undefined
  /** How many to read at once, 20 by default and at most 50. */
  limit?: number | undefined
}

/** A page of the signed-in user's mentions, newest first, with the users they name. */
export interface MentionPage {
  /** Only mentions in records the user can still see. A page may hold fewer than the limit. */
  mentions: ListedMention[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
  /** Names and avatars by user id, for authors and everyone the excerpts mention. */
  users: Record<string, UserProfile>
}

const excerptLength = 280
/** How many mentions to read at once when finding a group's organization. The first page nearly always says. */
const groupPage = 50

/** The mentions table. */
export const mentionsSchema: FeatureSchema = {
  [mentionModel]: {
    fields: {
      orgId: { type: "string", defaultValue: "" },
      userId: { type: "string" },
      authorId: { type: "string", required: false },
      feature: { type: "string" },
      subjectType: { type: "string" },
      subjectId: { type: "string" },
      groupId: { type: "string", required: false },
      excerpt: { type: "string", required: false },
      createdAt: { type: "date" }
    },
    indexes: [
      { fields: ["userId", "orgId", "createdAt"], name: "mention_by_user" },
      { fields: ["subjectType", "subjectId", "userId"], name: "mention_by_subject", unique: true },
      { fields: ["feature", "groupId"], name: "mention_by_group" },
      { fields: ["authorId"], name: "mention_by_author" }
    ]
  }
}

/** Splits ids into lists of at most 90, under D1's limit of 100 bound parameters. */
function chunks<Item>(items: readonly Item[], size = 90): Item[][] {
  const lists: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    lists.push(items.slice(start, start + size))
  }
  return lists
}

// A page cursor holds the last row's time and id, so rows that share a time are never skipped or repeated.
function encodeCursor(time: Date, id: string): string {
  return btoa(JSON.stringify([time.toISOString(), id]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function decodeCursor(cursor: string): { time: Date; id: string } {
  try {
    const [time, id] = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as unknown[]
    const date = new Date(String(time))
    if (typeof time === "string" && typeof id === "string" && !Number.isNaN(date.getTime())) {
      return { time: date, id }
    }
  } catch {
    // Reported below.
  }
  throw new BetterAppsError("INVALID_INPUT", "That page cursor isn't valid.")
}

const excerptOf = (text: string | null | undefined) => (text ? truncateText(text, excerptLength) : null)

/** What changing the mentions table for one event takes. */
interface Delivery extends Pick<EventContext, "db" | "subjects"> {
  /** The feature whose event it is, which its mentions are recorded under. */
  feature: string
  event: BetterAppsEvent
}

const inRecord = ({ subjectType, subjectId }: SubjectRef): Where[] => [
  { field: "subjectType", value: subjectType },
  { field: "subjectId", value: subjectId }
]

async function orgOfRecord({ subjects, event }: Delivery, { subjectType, subjectId }: SubjectRef): Promise<string> {
  return (await subjects.getOrgId({ subjectType, subjectId }, event.actor)) ?? ""
}

/** The organization of the records in a group. A deleted record has none, so it looks for one that still does. */
async function orgOfGroup({ db, subjects, event }: Delivery, group: readonly Where[]): Promise<string> {
  let after: { id: string } | undefined
  for (;;) {
    const rows = await db.findMany<Pick<Mention, "id" | "subjectType" | "subjectId">>({
      model: mentionModel,
      where: group,
      sortBy: { field: "id", direction: "asc" },
      after,
      limit: groupPage,
      select: ["id", "subjectType", "subjectId"]
    })
    const orgIds = await subjects.getOrgIds(
      rows.map(({ subjectType, subjectId }) => ({ subjectType, subjectId })),
      event.actor
    )
    const orgId = orgIds.find((found) => found !== null && found !== "")
    const last = rows.at(-1)
    if (orgId || !last || rows.length < groupPage) {
      return orgId ?? ""
    }
    after = { id: last.id }
  }
}

/**
 * Puts the mentions `where` matches in the organization `currentOrg` finds. Events can arrive late and out of order, so
 * none is trusted to say where a record is. It asks again after each write, since a later move may have been handled
 * between the two. `storedOrg` is the organization the mentions are stored with, when it's known.
 */
async function followMove(
  db: DatabaseAdapter,
  where: readonly Where[],
  currentOrg: () => Promise<string>,
  storedOrg?: string
): Promise<void> {
  let stored = storedOrg
  let orgId = await currentOrg()
  while (orgId !== stored) {
    await db.updateMany({ model: mentionModel, where, update: { orgId } })
    stored = orgId
    orgId = await currentOrg()
  }
}

async function addMention(delivery: Delivery, mention: NewMention): Promise<void> {
  const { db, feature, event } = delivery
  const record = inRecord(mention)
  const where: Where[] = [...record, { field: "userId", value: mention.userId }]
  const currentOrg = async () => orgOfRecord(delivery, mention)
  let row = await db.findOne<Mention>({ model: mentionModel, where })
  if (!row) {
    const orgId = await currentOrg()
    try {
      row = await db.create<Mention>({
        model: mentionModel,
        data: {
          orgId,
          userId: mention.userId,
          authorId: mention.authorId ?? null,
          feature,
          subjectType: mention.subjectType,
          subjectId: mention.subjectId,
          groupId: mention.groupId ?? null,
          excerpt: excerptOf(mention.excerpt),
          createdAt: mention.createdAt ?? event.createdAt
        }
      })
    } catch (error) {
      // Another delivery of the same event added it first.
      row = await db.findOne<Mention>({ model: mentionModel, where })
      if (!row) {
        throw error
      }
    }
  }
  // The record may have moved before the mention was there to move with it.
  await followMove(db, record, currentOrg, row.orgId)
}

async function applyChanges(delivery: Delivery, changes: MentionChanges): Promise<void> {
  const { db, feature } = delivery
  for (const mention of changes.add ?? []) {
    await addMention(delivery, mention)
  }
  for (const { keep, excerpt, ...ref } of changes.edit ?? []) {
    const record = inRecord(ref)
    const dropped: Where[] =
      keep.length === 0 ? record : [...record, { field: "userId", operator: "not_in", value: [...keep] }]
    await db.deleteMany({ model: mentionModel, where: dropped })
    if (excerpt !== undefined) {
      await db.updateMany({ model: mentionModel, where: record, update: { excerpt: excerptOf(excerpt) } })
    }
  }
  for (const ref of changes.move ?? []) {
    await followMove(db, inRecord(ref), async () => orgOfRecord(delivery, ref))
  }
  for (const groupId of changes.moveGroups ?? []) {
    const group: Where[] = [
      { field: "feature", value: feature },
      { field: "groupId", value: groupId }
    ]
    await followMove(db, group, async () => orgOfGroup(delivery, group))
  }
  for (const ref of changes.remove ?? []) {
    await db.deleteMany({ model: mentionModel, where: inRecord(ref) })
  }
  for (const groups of chunks(changes.removeGroups ?? [])) {
    await db.deleteMany({
      model: mentionModel,
      where: [
        { field: "feature", value: feature },
        { field: "groupId", operator: "in", value: groups }
      ]
    })
  }
  for (const users of chunks(changes.removeUsers ?? [])) {
    for (const field of ["userId", "authorId"]) {
      await db.deleteMany({
        model: mentionModel,
        where: [
          { field: "feature", value: feature },
          { field, operator: "in", value: users }
        ]
      })
    }
  }
}

/** Handlers for every source's events, keyed by the emitting feature, then the event type. */
function handlersOf(sources: readonly MentionSource[]) {
  const on: Record<string, Record<string, EventHandler>> = {}
  for (const source of sources) {
    for (const [type, toChanges] of Object.entries(source.events)) {
      const handlers = (on[source.feature] ??= {})
      const previous = handlers[type]
      handlers[type] = async (event, context) => {
        await previous?.(event, context)
        const changes = toChanges(event)
        if (changes) {
          await applyChanges({ db: context.db, subjects: context.subjects, feature: source.feature, event }, changes)
        }
      }
    }
  }
  return on
}

const listInput: z.ZodType<ListMentionsInput | undefined, ListMentionsInput | undefined> = z
  .strictObject({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.number().int().min(1).max(50).optional()
  })
  .optional()

/**
 * Who was mentioned where, so a user can list their mentions, such as in an inbox. Sources from other features fill
 * it from their events; it checks access when listing, so mentions in records a user can no longer see stay hidden.
 */
export function mentions(options: MentionsOptions) {
  return defineFeature({
    id: "mentions",
    schema: mentionsSchema,
    http: mentionsHttp,
    on: handlersOf(options.sources),
    usesSubjects: [...new Set(options.sources.flatMap((source) => source.subjectTypes))],
    options,
    actions: {
      /**
       * Lists where the caller was mentioned in the organization they're in now, the newest first.
       *
       * Someone who isn't in an organization gets the ones outside any. Mentions in records they can no longer see are left
       * out, so a page can hold fewer than `limit` and still have a next one.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws INVALID_INPUT The `cursor` isn't valid.
       */
      listMentions: defineAction({
        input: listInput,
        handler: async ({ input, actor, db, subjects, identity, request }): Promise<MentionPage> => {
          if (!actor) {
            throw new BetterAppsError("UNAUTHENTICATED", "Sign in to see your mentions.")
          }
          const limit = input?.limit ?? 20
          const after = input?.cursor === undefined ? undefined : decodeCursor(input.cursor)
          const rows = await db.findMany<Mention>({
            model: mentionModel,
            where: [
              { field: "userId", value: actor.userId },
              { field: "orgId", value: actor.orgId ?? "" }
            ],
            sortBy: [
              { field: "createdAt", direction: "desc" },
              { field: "id", direction: "desc" }
            ],
            after: after && { createdAt: after.time, id: after.id },
            limit: limit + 1
          })
          const page = rows.slice(0, limit)
          const last = page.at(-1)
          const cursor = rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null
          // Mentions in subject types nobody declares any more, such as a removed source's, are skipped.
          const known = page.filter((mention) => subjects.has(mention.subjectType))
          // The request counts, so mentions in records a share link the user opened reaches show too.
          const visible = await subjects.canViewMany(
            known.map(({ subjectType, subjectId }) => ({ actor, subjectType, subjectId, request }))
          )
          const shown = known.filter((_, index) => visible[index])
          const ids = shown.flatMap(({ authorId, excerpt }) => [authorId ?? "", ...parseMentions(excerpt ?? "")])
          return {
            mentions: shown.map((mention) => ({ ...mention, orgId: mention.orgId || null })),
            cursor,
            users: await lookupProfiles(identity, ids)
          }
        }
      }),
      removeUser: defineAction({
        input: z.object({ userId: z.string().min(1).max(255) }),
        serverOnly: true,
        handler: async ({ input, db }) => {
          for (const field of ["userId", "authorId"]) {
            await db.deleteMany({ model: mentionModel, where: [{ field, value: input.userId }] })
          }
          return { userId: input.userId }
        }
      })
    }
  })
}

/** The mentions feature as `mentions()` returns it. */
export type MentionsFeature = ReturnType<typeof mentions>
