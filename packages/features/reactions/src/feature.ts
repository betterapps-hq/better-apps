import {
  setupFeature,
  lookupProfiles,
  maxIdLength,
  type Actor,
  type BetterAppsEvent,
  type EventHandlers,
  type StandardSchemaV1,
  type UserProfile,
  type Where,
  type WriteOperation,
  type WriteResult
} from "better-apps"
import { z } from "zod"
import {
  isModerator,
  moderates,
  orgOf,
  orgsOf,
  requireModerator,
  requireReactor,
  requireView,
  requireViewer,
  viewable,
  type Context
} from "./access.js"
import { isEmoji, maxEmojiLength, normalizeEmoji } from "./emoji.js"
import { ReactionsError } from "./errors.js"
import {
  eventsFor,
  reactionEvents,
  type ReactionEventData,
  type ReactionRemovedData,
  type ReactionsEventData,
  type RemovalReason
} from "./events.js"
import { reactionsHttp } from "./http.js"
import type {
  EmojiList,
  ListReactionsInput,
  ListReactorsInput,
  ReactionRules,
  ReactionsOptions,
  ReactionSubject,
  ReactionTarget,
  ReactorTarget,
  ReactorVisibility,
  TypesOf,
  UserReactionTarget
} from "./options.js"
import { moveModel, reactionModel, reactionsSchema, removalModel, type Reaction, type ReactionMove } from "./schema.js"

const { defineAction } = setupFeature({ events: reactionEvents })

/** One emoji's reactions on a record. */
export interface ReactionSummary {
  /** The emoji, or one of the app's own names, such as `:shipit:`. */
  emoji: string
  /** How many people reacted with it. */
  count: number
  /** Whether the signed-in user reacted with it. */
  reacted: boolean
}

/** What `listReactions` returns. */
export interface ReactionList {
  /**
   * Each record's reactions, in the order to show them, by the record's id. It's `null` for a record that doesn't exist
   * or that the caller can't see.
   */
  reactions: Record<string, ReactionSummary[] | null>
}

/** A page of the people who reacted with one emoji, first reaction first, with their names and avatars. */
export interface ReactorPage {
  /** The people who reacted, the first one first. */
  userIds: string[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
  /** The names and avatars of the people in `userIds`, by id. Someone the app no longer knows isn't in it. */
  users: Record<string, UserProfile>
}

/** One person's reaction on a record, as `react` and `unreact` return it. */
export interface UserReaction extends Omit<Reaction, "orgId" | "slot"> {
  /** The organization that owns the record, or `null` when the app has none. */
  orgId: string | null
}

/** What `react` returns. */
export interface ReactResult {
  /** The signed-in user's reaction with that emoji. */
  reaction: UserReaction
  /** Whether this call added it. It's `false` when the user had already reacted with that emoji. */
  added: boolean
  /** The reactions this one took the place of, when each person has one reaction; usually one, and none otherwise. */
  replaced: UserReaction[]
}

/** What `unreact` returns. */
export interface UnreactResult {
  /** The reaction that was there, or `null` when the user hadn't reacted with that emoji. */
  reaction: UserReaction | null
  /** Whether this call removed it. */
  removed: boolean
}

/** How reactions work on one record, from `getSettings`, such as for a picker. */
export interface ReactionSettings {
  /** The reactions allowed, in order, or `null` when any single emoji is. */
  emojis: string[] | null
  /** Whether the allowed reactions depend on the record's organization, so records of one type can differ. */
  emojisByOrg: boolean
  /** How many different emoji one person can react with on the record. */
  maxPerUser: number
  /** How many different emoji the record can have. */
  maxEmojis: number
  /**
   * Who sees who reacted: `viewers`, everyone signed in who can see the record; `public`, also signed-out visitors of
   * public records; `hidden`, only moderators.
   */
  reactorVisibility: ReactorVisibility
}

/** A reaction event a viewer's browser may see, from `toClientEvent`. */
export type ClientReactionEvent = ClientReactionChange | ClientRecordChange

/** One person's reaction added or removed. */
export interface ClientReactionChange {
  id: string
  type: "reaction.added" | "reaction.removed"
  subjectType: string
  subjectId: string
  /** Who reacted, or `null` when the viewer may not see who did. */
  userId: string | null
  emoji: string
  /** How many reactions with this emoji the record had just after the change, when the server knew. */
  count?: number | undefined
  /** Whether the viewer made the change, such as from another tab. */
  mine: boolean
}

/**
 * Many of a record's reactions changed at once, such as when a moderator removed them or the record moved to another
 * organization, so a browser loads the record again rather than receiving each change.
 */
export interface ClientRecordChange {
  id: string
  type: "subject.changed"
  subjectType: string
  subjectId: string
}

/** Size and count limits. Queries that pass lists of ids stay under D1's 100 bound parameters. */
export const limits = {
  subjectsPerList: 50,
  reactorsPerPage: 20,
  maxReactorsPerPage: 50,
  maxPerUser: 20,
  maxEmojis: 50,
  emojiLength: maxEmojiLength
} as const

/** How long a removal is remembered, which only needs to outlast requests under way. */
const removalMemoryMs = 60 * 60_000
/**
 * How many reactions one call of a bulk job removes. Its batch takes a few statements, plus one `reaction.removed` event
 * each for an app that subscribes to them, so a call stays well within a database's limits per request.
 */
const removalPage = 100
/**
 * How many reactions one batch moves. Each takes its own update statement, and the page also looks up what the same
 * people have in the new organization, so a page stays under D1's 50 queries per request on its free plan and its
 * query's ids under D1's 100 bound parameters.
 */
const movePageSize = 30
/** How long a record's move row is kept after a move last wrote it, which only needs to outlast moves under way. */
const moveMemoryMs = 30 * 24 * 60 * 60_000
/** How long an organization's own list of emoji is reused before it's asked for again. */
const emojiListMs = 60_000

type Emojis = ReadonlyMap<string, number> | null

/** How reactions work on one subject type, resolved once when the feature is created. */
interface Settings {
  rules: ReactionRules
  /** The allowed reactions and their order for an organization, or `null` for any single emoji. */
  emojisFor: EmojiSource
  maxPerUser: number
  maxEmojis: number
  reactorVisibility: ReactorVisibility
  /** Whether a reaction is checked against the record again once saved, and taken back if it went away meanwhile. */
  checkAfterReact: boolean
}

type Config = Readonly<Record<string, Settings>>

/** The subject types comments declares for its own records, which reactions clean up after. */
const commentTypes = { thread: "comments.thread", comment: "comments.comment" } as const

function resolveEmojis(list: readonly string[]): Map<string, number> {
  if (list.length === 0) {
    throw new Error("Leave out `emojis` to allow any emoji, rather than passing an empty list.")
  }
  const emojis = new Map<string, number>()
  for (const entry of list) {
    if (entry.length === 0 || entry.length > limits.emojiLength) {
      throw new Error(`Reactions are 1 to ${limits.emojiLength} characters, so "${entry}" can't be one.`)
    }
    const emoji = normalizeEmoji(entry)
    if (emojis.has(emoji)) {
      throw new Error(`The "${entry}" reaction is listed twice.`)
    }
    emojis.set(emoji, emojis.size)
  }
  return emojis
}

/**
 * An organization's own list, which can be edited by its people, so entries that can't be reactions and repeats are
 * skipped rather than failing every request. An empty list allows no reactions.
 */
function forgivingEmojis(list: readonly unknown[]): Map<string, number> {
  const emojis = new Map<string, number>()
  for (const entry of list) {
    if (typeof entry !== "string" || entry.length === 0 || entry.length > limits.emojiLength) {
      continue
    }
    const emoji = normalizeEmoji(entry)
    if (!emojis.has(emoji)) {
      emojis.set(emoji, emojis.size)
    }
  }
  return emojis
}

/** An organization's allowed reactions, and, for lists that depend on the organization, a way to forget them. */
type EmojiSource = ((orgId: string) => Promise<Emojis>) & { byOrg: boolean; forget: (orgId?: string) => void }

function emojiSource(subjectType: string, list: EmojiList | undefined): EmojiSource {
  const fixed = (emojis: Emojis): EmojiSource =>
    Object.assign(async () => emojis, { byOrg: false, forget: () => undefined })
  if (!list) {
    return fixed(null)
  }
  if (typeof list !== "function") {
    return fixed(resolveEmojis(list))
  }
  // Each organization's list is reused for a minute, so a page of records asks once.
  const cache = new Map<string, { emojis: Emojis; until: number }>()
  const forget = (orgId?: string) => {
    if (orgId === undefined) {
      cache.clear()
    } else {
      cache.delete(orgId ?? "")
    }
  }
  const source = async (orgId: string) => {
    const cached = cache.get(orgId)
    if (cached && cached.until > Date.now()) {
      return cached.emojis
    }
    const emojis = forgivingEmojis(await list({ subjectType, orgId: orgId === "" ? null : orgId }))
    if (cache.size >= 1000) {
      cache.clear()
    }
    cache.set(orgId, { emojis, until: Date.now() + emojiListMs })
    return emojis
  }
  return Object.assign(source, { byOrg: true, forget })
}

function resolveCount(name: string, value: number, max: number): number {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`\`${name}\` must be a whole number from 1 to ${max}.`)
  }
  return value
}

function resolve(options: ReactionsOptions): Config {
  if (Object.keys(options.subjects).length === 0) {
    throw new Error("Reactions need at least one subject type.")
  }
  const config: Record<string, Settings> = {}
  for (const [subjectType, rules] of Object.entries(options.subjects)) {
    config[subjectType] = {
      rules,
      emojisFor: emojiSource(subjectType, rules.emojis ?? options.emojis),
      maxPerUser: resolveCount("maxPerUser", rules.maxPerUser ?? options.maxPerUser ?? limits.maxPerUser, 100),
      maxEmojis: resolveCount("maxEmojis", rules.maxEmojis ?? options.maxEmojis ?? limits.maxEmojis, 500),
      reactorVisibility: rules.reactorVisibility ?? options.reactorVisibility ?? "viewers",
      checkAfterReact: rules.checkAfterReact ?? true
    }
  }
  return config
}

/** The settings of a subject type, or `INVALID_INPUT` when reactions aren't set up for it. */
function settingsOf(config: Config, subjectType: string): Settings {
  if (!Object.hasOwn(config, subjectType)) {
    throw new ReactionsError("INVALID_INPUT", `Reactions aren't set up for the "${subjectType}" subject type.`)
  }
  return config[subjectType] as Settings
}

/** The stored spelling of an allowed reaction, or `INVALID_INPUT`. */
function allowedEmoji(emojis: Emojis, emoji: string): string {
  const normalized = normalizeEmoji(emoji)
  const allowed = emojis ? emojis.has(normalized) : isEmoji(normalized)
  if (!allowed) {
    throw new ReactionsError("INVALID_INPUT", `"${emoji}" isn't a reaction this app allows.`)
  }
  return normalized
}

/** How many ids one `in` list holds, under D1's limit of 100 bound parameters. */
const chunkSize = 90

/** Splits ids into lists of at most `chunkSize`. */
function chunks<Item>(items: readonly Item[], size = chunkSize): Item[][] {
  const lists: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    lists.push(items.slice(start, start + size))
  }
  return lists
}

/** The lowest of a person's places on a record that's free, or `-1` when all are taken. */
function freeSlot(taken: ReadonlySet<number>, maxPerUser: number): number {
  for (let slot = 0; slot < maxPerUser; slot += 1) {
    if (!taken.has(slot)) {
      return slot
    }
  }
  return -1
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
  throw new ReactionsError("INVALID_INPUT", "That page cursor isn't valid.")
}

const subjectType = z.string().min(1).max(maxIdLength)
const subjectId = z.string().min(1).max(maxIdLength)
const userId = z.string().min(1).max(maxIdLength)
const emoji = z.string().min(1).max(limits.emojiLength)
const subject = z.strictObject({ subjectType, subjectId })
const target = subject.extend({ emoji })
const inputs = {
  listReactions: z.strictObject({ subjectType, subjectIds: z.array(subjectId).max(limits.subjectsPerList) }),
  subject,
  target,
  reactor: subject.extend({ userId }),
  userReaction: target.extend({ userId }),
  listReactors: target.extend({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.number().int().min(1).max(limits.maxReactorsPerPage).optional()
  }),
  moveSubject: subject.extend({ toOrgId: z.string().max(maxIdLength).nullable() }),
  removeUser: z.strictObject({ userId, orgId: z.string().max(maxIdLength).nullable().optional() }),
  forgetEmojis: z.strictObject({ orgId: z.string().max(maxIdLength).nullable().optional() })
}

/** One record's reactions in one organization. */
const onRecord = (ref: ReactionSubject, orgId: string): Where[] => [
  { field: "subjectType", value: ref.subjectType },
  { field: "subjectId", value: ref.subjectId },
  { field: "orgId", value: orgId }
]

/** What reactions helpers write with: an action's or a subscriber's database and events. */
type Writer = { db: Context["db"]; emit: Context["emit"] }

const removal = (row: Reaction, reason: RemovalReason, bulk = false): ReactionRemovedData => ({
  subjectType: row.subjectType,
  subjectId: row.subjectId,
  orgId: row.orgId,
  userId: row.userId,
  emoji: row.emoji,
  reason,
  ...(bulk ? { bulk: true } : {})
})

/**
 * The writes that remove reactions: each is deleted and remembered by its id, so a batch that removes one another
 * removal already took fails, with its events, rather than reporting it twice. Old memories go at the same time. They
 * use the server's clock, not the action's `now`, which an import can set to another time.
 */
function removals(rows: readonly Reaction[]): WriteOperation[] {
  const now = new Date()
  return [
    ...chunks(rows.map((row) => row.id)).map((ids): WriteOperation => ({
      type: "deleteMany",
      model: reactionModel,
      where: [{ field: "id", operator: "in", value: ids }]
    })),
    { type: "createMany", model: removalModel, data: rows.map((row) => ({ id: row.id, createdAt: now })) },
    {
      type: "deleteMany",
      model: removalModel,
      where: [{ field: "createdAt", operator: "lt", value: new Date(now.getTime() - removalMemoryMs) }]
    }
  ]
}

/**
 * Runs one page of a job, reading it again when its batch fails, such as one that lost a race with another removal. The
 * third failure in a row is thrown. Each committed page stays done, so calling again picks up where it stopped.
 */
async function retried<Output>(page: () => Promise<Output>): Promise<Output> {
  for (let failures = 1; ; failures += 1) {
    try {
      return await page()
    } catch (error) {
      if (failures >= 3) {
        throw error
      }
    }
  }
}

/** One call of a bulk job. */
export interface BulkStep {
  /** Whether nothing is left to do. Call it again until it's `true`. */
  done: boolean
}

/** One call of a bulk removal. */
export interface RemovalStep extends BulkStep {
  /** How many reactions this call removed. */
  removed: number
}

/** The records some reactions are on, once each. */
function recordsOf(rows: readonly Reaction[]): ReactionSubject[] {
  const records = new Map(rows.map((row) => [JSON.stringify([row.subjectType, row.subjectId]), row]))
  return [...records.values()].map((row) => ({ subjectType: row.subjectType, subjectId: row.subjectId }))
}

/**
 * Removes a page of the reactions `find` returns, emitting `reaction.removed` for each. Removals marked `bulk` stay with
 * server subscribers, and browsers hear of them with one `subject.changed` per record, written with the page, so a job
 * that stops partway still reaches them. Returns how many went, and whether that was the last page.
 */
async function removePage(
  writer: Writer,
  find: (limit: number) => Promise<Reaction[]>,
  reason: RemovalReason,
  bulk = true
): Promise<RemovalStep> {
  return retried(async () => {
    const rows = await find(removalPage)
    if (rows.length > 0) {
      for (const row of rows) {
        writer.emit("reaction.removed", removal(row, reason, bulk))
      }
      if (bulk) {
        for (const record of recordsOf(rows)) {
          writer.emit("subject.changed", record)
        }
      }
      await writer.db.batch(removals(rows))
    }
    return { removed: rows.length, done: rows.length < removalPage }
  })
}

/**
 * Up to `limit` reactions on some records of one subject type, from every organization or all but one, reading at most
 * `maxReads` lists of ids, with the ids that may still have more once this page is handled. Ids before the list that
 * filled the page have none left, so a next page doesn't read them again.
 */
async function pageOf(
  db: Context["db"],
  subjectType: string,
  subjectIds: readonly string[],
  limit: number,
  { notOrgId, maxReads = Infinity }: { notOrgId?: string | undefined; maxReads?: number } = {}
): Promise<{ rows: Reaction[]; rest: string[]; reads: number }> {
  const ids = [...new Set(subjectIds)]
  const rows: Reaction[] = []
  let reads = 0
  for (const [index, list] of chunks(ids).entries()) {
    if (reads >= maxReads) {
      return { rows, rest: ids.slice(index * chunkSize), reads }
    }
    reads += 1
    rows.push(
      ...(await db.findMany<Reaction>({
        model: reactionModel,
        where: [
          { field: "subjectType", value: subjectType },
          { field: "subjectId", operator: "in", value: list },
          ...(notOrgId === undefined ? [] : [{ field: "orgId", operator: "ne" as const, value: notOrgId }])
        ],
        limit: limit - rows.length
      }))
    )
    if (rows.length >= limit) {
      return { rows, rest: ids.slice(index * chunkSize), reads }
    }
  }
  return { rows, rest: [], reads }
}

/** Finds a page of one record's reactions, from every organization or all but one. */
const reactionsOn =
  (db: Context["db"], ref: ReactionSubject, notOrgId?: string) =>
  async (limit: number): Promise<Reaction[]> =>
    (await pageOf(db, ref.subjectType, [ref.subjectId], limit, { notOrgId })).rows

/**
 * Records to clean up after, by subject type. For a move, the organization they moved to, and the record whose move they
 * follow, such as a thread for its comments.
 */
type Cleanup = ReactionsEventData["cleanup.continued"]

/**
 * How many lists of ids one delivery of a removal cleanup reads looking for reactions. With one page of removals, a
 * delivery stays under D1's 50 queries per request on its free plan; the rest continues in later runs.
 */
const cleanupReads = 10
/** How many batches of removals one delivery of a cleanup writes, each a few statements besides its rows. */
const cleanupBatches = 3
/**
 * One delivery of a move cleanup's share: up to 15 reactions, reading at most five lists of ids, over at most two
 * batches, each tried once, so a failed batch leaves its page for the next run rather than reading it again. Taking the
 * turn takes five queries, or checking it two. A batch of r reactions takes a lookup, two statements that hold the turn,
 * an update for each reaction that moves, three for merged ones, and an insert per eight of its events, at most two per
 * reaction: at most 6 + r + r / 4, so 32 for two batches. A failed batch takes one more read, and the outbox writes three
 * of its own. That's at most 46 queries, under D1's 50 per request on its free plan.
 */
const moveCleanup = { room: 15, reads: 5, batches: 2 } as const

/**
 * Removes or moves the reactions on records that went away or moved, such as comments' threads: one page of them per
 * delivery, reading at most `cleanupReads` lists of ids to find it. What's left continues with a `cleanup.continued`
 * event in the next `app.deliverEvents()` run, and the last page of a move emits `move.finished`. Subject types
 * reactions no longer set up are skipped.
 */
async function cleanUp(config: Config, writer: Writer & Pick<Context, "subjects">, job: Cleanup, turnTaken = false) {
  const { move } = job
  const records = job.records.filter(
    (record) => record.subjectIds.length > 0 && Object.hasOwn(config, record.subjectType)
  )
  const turn = move && { subject: move.subject, toOrgId: move.toOrgId }
  if (turn && !turnTaken) {
    // A move runs over several deliveries, so the record it follows may have moved again since, or been deleted. A
    // newer move takes the turn once its event arrives, and deletion takes it for good; either stops this one, and so
    // does the record being in another organization, for a newer move whose event hasn't arrived yet, so an older job
    // never undoes a newer move. Each page's batch holds the turn too, for a newer move that arrives while the page
    // runs. Records of its that went away meanwhile, such as a deleted comment, don't stop it: their reactions go with
    // their own removal.
    const [current, orgId] = await Promise.all([hasTurn(writer.db, turn), orgOf(writer.subjects, turn.subject, null)])
    if (!current || orgId !== turn.toOrgId) {
      return
    }
  }
  // One page's worth of reactions per delivery, over a few batches at most, such as a thread's and its comments'.
  let room: number = move ? moveCleanup.room : removalPage
  let reads: number = move ? moveCleanup.reads : cleanupReads
  const maxBatches = move ? moveCleanup.batches : cleanupBatches
  for (let batches = 0; batches < maxBatches && room > 0 && reads > 0 && records.length > 0;) {
    const record = records[0] as Cleanup["records"][number]
    let rest: string[] = []
    let found = 0
    const find = async (limit: number) => {
      const page = await pageOf(writer.db, record.subjectType, record.subjectIds, Math.min(limit, room), {
        notOrgId: move?.toOrgId,
        maxReads: reads
      })
      rest = page.rest
      found = page.rows.length
      reads -= page.reads
      return page.rows
    }
    const step = await (move
      ? movePage(writer, settingsOf(config, record.subjectType), record.subjectType, find, move.toOrgId, turn)
      : removePage(writer, find, "subjectRemoved"))
    if ("superseded" in step && step.superseded === true) {
      return
    }
    if ("again" in step && step.again === true) {
      // The page's batch failed, such as on a reaction that landed meanwhile: the next run reads it again.
      break
    }
    room -= found
    batches += found > 0 ? 1 : 0
    records[0] = { ...record, subjectIds: rest }
    if (rest.length === 0) {
      records.shift()
    }
  }
  if (records.length > 0) {
    writer.emit("cleanup.continued", { ...job, records } satisfies Cleanup, { later: true })
  } else if (move) {
    // Left for later, as a next page is, so it's written with this delivery's removal from the outbox, under an id
    // derived from it, and a retried or overlapping delivery of the last page emits it once.
    writer.emit(
      "move.finished",
      {
        ...move.subject,
        fromOrgId: move.fromOrgId,
        toOrgId: move.toOrgId,
        moveEventId: move.moveEventId
      } satisfies ReactionsEventData["move.finished"],
      { later: true }
    )
  }
}

/**
 * Moves a page of the reactions `find` returns, on records of one subject type, to another organization. A person's
 * reaction that they already made in that organization, or that has no free place there, is removed with
 * `reaction.removed` and the reason `merged`. Each record the page touched gets `subject.moved`, written with the page,
 * so a job that stops partway still reaches browsers for the pages done. Returns how many moved, and whether that was the
 * last page.
 */
async function movePage(
  writer: Writer,
  settings: Settings,
  type: string,
  find: (limit: number) => Promise<Reaction[]>,
  toOrgId: string,
  turn?: Turn
): Promise<{ moved: number; superseded?: boolean; again?: boolean } & BulkStep> {
  const { db } = writer
  const page = async (): Promise<{ moved: number; superseded?: boolean; again?: boolean } & BulkStep> => {
    const rows = await find(movePageSize)
    if (rows.length === 0) {
      return { moved: 0, done: true }
    }
    // What the same people already have on the same records in the new organization.
    const there = await db.findMany<Reaction>({
      model: reactionModel,
      where: [
        { field: "subjectType", value: type },
        { field: "subjectId", operator: "in", value: [...new Set(rows.map((row) => row.subjectId))] },
        { field: "orgId", value: toOrgId },
        { field: "userId", operator: "in", value: [...new Set(rows.map((row) => row.userId))] }
      ]
    })
    const people = new Map<string, { emojis: Set<string>; slots: Set<number> }>()
    const personOn = (row: Reaction) => {
      const key = JSON.stringify([row.subjectId, row.userId])
      const found = people.get(key) ?? { emojis: new Set<string>(), slots: new Set<number>() }
      people.set(key, found)
      return found
    }
    for (const row of there) {
      personOn(row).emojis.add(row.emoji)
      personOn(row).slots.add(row.slot)
    }
    const updates: WriteOperation[] = []
    const dropped: Reaction[] = []
    for (const row of rows) {
      const person = personOn(row)
      const slot = person.emojis.has(row.emoji) ? -1 : freeSlot(person.slots, settings.maxPerUser)
      if (slot === -1) {
        dropped.push(row)
        continue
      }
      person.emojis.add(row.emoji)
      person.slots.add(slot)
      updates.push({
        type: "update",
        model: reactionModel,
        where: [{ field: "id", value: row.id }],
        update: { orgId: toOrgId, slot }
      })
    }
    for (const row of dropped) {
      writer.emit("reaction.removed", removal(row, "merged", true))
    }
    for (const record of recordsOf(rows)) {
      writer.emit("subject.moved", { ...record, toOrgId })
    }
    // A reaction that lands in the new organization meanwhile can take a place this page meant to use, which fails the
    // batch, and the page is read again. One removed meanwhile updates nothing, so it isn't counted as moved. A job's
    // batch also holds its record's turn, so it fails, and the job stops, once a newer move or deletion has taken it.
    // A job's page is tried once, so a delivery stays within its share of queries, and a failed one waits for the next.
    const held = turn ? holdTurn(turn) : []
    let results: WriteResult[]
    try {
      results = await db.batch([...held, ...updates, ...(dropped.length > 0 ? removals(dropped) : [])])
    } catch (error) {
      if (!turn) {
        throw error
      }
      return (await hasTurn(db, turn))
        ? { moved: 0, done: false, again: true }
        : { moved: 0, done: true, superseded: true }
    }
    return {
      moved: results.slice(held.length, held.length + updates.length).filter((result) => result !== null).length,
      done: rows.length < movePageSize
    }
  }
  return turn ? page() : retried(page)
}

/** A move of a record that reactions follow: the record, and the organization it took the record to. */
interface Turn {
  subject: ReactionSubject
  toOrgId: string
}

/**
 * The id of a record's turn row: the record's own id, which fits the 36 characters MySQL's `id` columns hold. Only
 * comments' threads are followed, so it needs no subject type.
 */
const turnId = (ref: ReactionSubject) => ref.subjectId

const findTurn = async (db: Context["db"], subject: ReactionSubject) =>
  db.findOne<ReactionMove>({ model: moveModel, where: [{ field: "id", value: turnId(subject) }] })

/** Whether a move still holds its record's turn: the record isn't deleted, and no move elsewhere has taken it since. */
async function hasTurn(db: Context["db"], turn: Turn): Promise<boolean> {
  const row = await findTurn(db, turn.subject)
  return row !== null && !row.deleted && row.toOrgId === turn.toOrgId
}

/** Writes a record's turn row, with a new claim. */
const turnRow = (subject: ReactionSubject, toOrgId: string, deleted: boolean): WriteOperation => ({
  type: "create",
  model: moveModel,
  data: { id: turnId(subject), toOrgId, deleted, claim: crypto.randomUUID(), heldAt: new Date() }
})

/** Deletes a record's turn row only while it's the claim that was read, so a claim made since fails the batch. */
const releaseClaim = (subject: ReactionSubject, row: Pick<ReactionMove, "claim">): WriteOperation => ({
  type: "deleteMany",
  model: moveModel,
  where: [
    { field: "id", value: turnId(subject) },
    { field: "claim", value: row.claim }
  ]
})

/** Clears rows no move has written for `moveMemoryMs`, other than the given record's. */
const pruneTurns = (subject: ReactionSubject): WriteOperation => ({
  type: "deleteMany",
  model: moveModel,
  where: [
    { field: "heldAt", operator: "lt", value: new Date(Date.now() - moveMemoryMs) },
    { field: "id", operator: "ne", value: turnId(subject) }
  ]
})

/**
 * Writes that fail their batch unless a move still holds its record's turn: its row is deleted and written again, and
 * once another move or the record's deletion has replaced it, the delete matches nothing and the write runs into the
 * newer row.
 */
function holdTurn(turn: Turn): WriteOperation[] {
  return [
    {
      type: "deleteMany",
      model: moveModel,
      where: [
        { field: "id", value: turnId(turn.subject) },
        { field: "toOrgId", value: turn.toOrgId },
        { field: "deleted", value: false }
      ]
    },
    turnRow(turn.subject, turn.toOrgId, false)
  ]
}

/**
 * Takes a record's turn for a move, and returns whether it holds it. Only a move to where the record is now takes it,
 * since the move that committed last is the one that put it there, whenever its event was emitted or arrives; a move
 * whose record has moved on, or was deleted, takes none. Each claim writes the row again with a new `claim`, and only
 * while the row is still the one it read, so a claim that read the row before another move's claim fails, its delivery
 * is retried, and it reads the record's organization again. Two moves to the same organization share the turn, since
 * a page holds it by organization, so both run.
 */
async function takeTurn(db: Context["db"], subjects: Context["subjects"], turn: Turn): Promise<boolean> {
  const [row, orgId] = await Promise.all([findTurn(db, turn.subject), orgOf(subjects, turn.subject, null)])
  if (row?.deleted === true || orgId !== turn.toOrgId) {
    return false
  }
  await db.batch([
    ...(row ? [releaseClaim(turn.subject, row)] : []),
    turnRow(turn.subject, turn.toOrgId, false),
    pruneTurns(turn.subject)
  ])
  return true
}

/**
 * Marks a record deleted, which stops any move of it, including one to no organization, until the row is cleared after
 * `moveMemoryMs`.
 */
async function endTurns(db: Context["db"], subject: ReactionSubject): Promise<void> {
  await db.batch([
    { type: "deleteMany", model: moveModel, where: [{ field: "id", value: turnId(subject) }] },
    turnRow(subject, "", true),
    pruneTurns(subject)
  ])
}

/** Orders a record's reactions: in the subject type's list order, or by when each emoji was first used. */
function byOrder(emojis: Emojis) {
  return (a: Summary, b: Summary) => {
    // Emoji no longer listed, which keep their reactions, go after the listed ones, by first use.
    const listed = emojis ? (emojis.get(a.emoji) ?? Infinity) - (emojis.get(b.emoji) ?? Infinity) : 0
    if (listed !== 0 && !Number.isNaN(listed)) {
      return listed
    }
    return a.first - b.first || (a.emoji < b.emoji ? -1 : 1)
  }
}

type Summary = ReactionSummary & { first: number }

async function listReactions(config: Config, context: Context): Promise<ReactionList> {
  const input = context.input as ListReactionsInput
  const settings = settingsOf(config, input.subjectType)
  const ids = [...new Set(input.subjectIds)]
  const refs = ids.map((id) => ({ subjectType: input.subjectType, subjectId: id }))
  const visible = await viewable(context, refs, { request: context.request })
  const shown = refs.filter((_, index) => visible[index])
  if (shown.length === 0) {
    return { reactions: Object.fromEntries(ids.map((id) => [id, null])) }
  }
  const { actor, db, subjects } = context
  const found = await orgsOf(subjects, shown, actor)
  const orgs = new Map(shown.map((ref, index) => [ref.subjectId, found[index] ?? ""]))
  const where: Where[] = [
    { field: "subjectType", value: input.subjectType },
    {
      field: "subjectId",
      operator: "in",
      value: shown.map((ref) => ref.subjectId)
    }
  ]
  const [groups, mine, lists] = await Promise.all([
    db.countGroups({ model: reactionModel, where, groupBy: ["subjectId", "orgId", "emoji"], min: ["createdAt"] }),
    actor
      ? db.findMany<Reaction>({
          model: reactionModel,
          where: [...where, { field: "userId", value: actor.userId }],
          select: ["subjectId", "orgId", "emoji"]
        })
      : [],
    // Each organization's list, looked up once. One that fails to load only loses its order here.
    Promise.all(
      [...new Set(orgs.values())].map(
        async (orgId) => [orgId, await settings.emojisFor(orgId).catch(() => null)] as const
      )
    )
  ])
  const listOf = new Map(lists)
  // Reactions stored under another organization than the record's current one stay hidden until `moveSubject`.
  const current = (id: unknown, orgId: unknown) => orgs.get(String(id)) === String(orgId)
  const reacted = new Set(
    mine.filter((row) => current(row.subjectId, row.orgId)).map((row) => JSON.stringify([row.subjectId, row.emoji]))
  )
  const summaries = new Map<string, Summary[]>()
  for (const { group, count, min } of groups) {
    if (!current(group.subjectId, group.orgId)) {
      continue
    }
    const id = String(group.subjectId)
    const emoji = String(group.emoji)
    const first = min?.createdAt instanceof Date ? min.createdAt.getTime() : 0
    summaries.set(id, [
      ...(summaries.get(id) ?? []),
      { emoji, count, reacted: reacted.has(JSON.stringify([id, emoji])), first }
    ])
  }
  const summaryOf = (id: string): ReactionSummary[] =>
    (summaries.get(id) ?? [])
      .sort(byOrder(listOf.get(orgs.get(id) ?? "") ?? null))
      .map(({ emoji, count, reacted: mineToo }) => ({ emoji, count, reacted: mineToo }))
  return { reactions: Object.fromEntries(ids.map((id, index) => [id, visible[index] ? summaryOf(id) : null])) }
}

async function listReactors(config: Config, context: Context): Promise<ReactorPage> {
  const input = context.input as ListReactorsInput
  const settings = settingsOf(config, input.subjectType)
  await requireView(context, input, { request: context.request })
  if (settings.reactorVisibility === "hidden" && !(await isModerator(settings.rules, context, input))) {
    throw new ReactionsError("FORBIDDEN", "Who reacted is kept private here.")
  }
  if (settings.reactorVisibility === "viewers" && !context.trusted) {
    const { actor } = context
    if (!actor) {
      throw new ReactionsError("UNAUTHENTICATED", "Sign in to see who reacted.")
    }
    // Someone who sees the record only through a grant, such as a share link, isn't one of its viewers.
    if (!(await context.subjects.canView(actor, input))) {
      throw new ReactionsError("FORBIDDEN", "Who reacted is kept private here.")
    }
  }
  const limit = input.limit ?? limits.reactorsPerPage
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
  const orgId = await orgOf(context.subjects, input, context.actor)
  const rows = await context.db.findMany<Reaction>({
    model: reactionModel,
    where: [...onRecord(input, orgId), { field: "emoji", value: normalizeEmoji(input.emoji) }],
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ],
    after: after && { createdAt: after.time, id: after.id },
    limit: limit + 1
  })
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  const userIds = page.map((row) => row.userId)
  return {
    userIds,
    cursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    users: await lookupProfiles(context.identity, userIds)
  }
}

async function getSettings(config: Config, context: Context): Promise<ReactionSettings> {
  const input = context.input as ReactionSubject
  const settings = settingsOf(config, input.subjectType)
  await requireView(context, input, { request: context.request })
  const emojis = await settings.emojisFor(await orgOf(context.subjects, input, context.actor))
  return {
    emojis: emojis && [...emojis.keys()],
    emojisByOrg: settings.emojisFor.byOrg,
    maxPerUser: settings.maxPerUser,
    maxEmojis: settings.maxEmojis,
    reactorVisibility: settings.reactorVisibility
  }
}

/** A stored reaction as calls answer it. */
const toUserReaction = ({ orgId, slot: _slot, ...reaction }: Reaction): UserReaction => ({
  ...reaction,
  orgId: orgId === "" ? null : orgId
})

const idsOf = (rows: readonly Reaction[]) => rows.map((row) => row.id).join(",")

async function react(config: Config, context: Context): Promise<ReactResult> {
  const input = context.input as ReactionTarget
  const settings = settingsOf(config, input.subjectType)
  const actor = await requireReactor(settings.rules, context, input)
  const { db } = context
  const orgId = await orgOf(context.subjects, input, actor)
  const emoji = allowedEmoji(await settings.emojisFor(orgId), input.emoji)
  const data: ReactionEventData = {
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    orgId,
    userId: actor.userId,
    emoji
  }
  const theirs = [...onRecord(input, orgId), { field: "userId", value: actor.userId }]
  for (let attempt = 1; ; attempt += 1) {
    const rows = await db.findMany<Reaction>({ model: reactionModel, where: theirs })
    const existing = rows.find((row) => row.emoji === emoji)
    if (existing) {
      return { reaction: toUserReaction(existing), added: false, replaced: [] }
    }
    // With one reaction each, a new emoji takes the place of the old one, as a single choice does.
    const replacing = settings.maxPerUser === 1 ? rows : []
    const slot = freeSlot(new Set(replacing.length > 0 ? [] : rows.map((row) => row.slot)), settings.maxPerUser)
    if (slot === -1 || (replacing.length === 0 && rows.length >= settings.maxPerUser)) {
      throw new ReactionsError("LIMIT_EXCEEDED", `You can react with up to ${settings.maxPerUser} emoji here.`)
    }
    // A record holds a limited number of different emoji. A swap away from an emoji nobody else uses makes room for
    // its new one. Two people adding new emoji at once can pass the limit by one each.
    const used = await db.countGroups({ model: reactionModel, where: onRecord(input, orgId), groupBy: ["emoji"] })
    const counts = new Map(used.map((group) => [String(group.group.emoji), group.count]))
    const freed = replacing.filter((row) => counts.get(row.emoji) === 1).length
    if (!counts.has(emoji) && used.length + 1 - freed > settings.maxEmojis) {
      throw new ReactionsError("LIMIT_EXCEEDED", `This already has ${settings.maxEmojis} different reactions.`)
    }
    // Events carry each emoji's count after the change, as this read saw it, so a browser can tell whether it missed one.
    for (const row of replacing) {
      context.emit("reaction.removed", { ...removal(row, "replaced"), count: (counts.get(row.emoji) ?? 1) - 1 })
    }
    context.emit("reaction.added", { ...data, count: (counts.get(emoji) ?? 0) + 1 })
    let saved = false
    try {
      const results = await db.batch([
        ...(replacing.length > 0 ? removals(replacing) : []),
        { type: "create", model: reactionModel, data: { ...data, slot, createdAt: context.now } }
      ])
      saved = true
      const reaction = results.at(-1) as Reaction
      await stillThere(settings, context, input, reaction)
      return { reaction: toUserReaction(reaction), added: true, replaced: replacing.map(toUserReaction) }
    } catch (error) {
      // Once saved, the reaction stands, so a failure after that is reported rather than retried as if it hadn't.
      if (saved || error instanceof ReactionsError) {
        throw error
      }
      // A person's emoji and places on a record are unique, and so is each removal, so a change of theirs that landed
      // meanwhile fails this batch, and none of its writes or events are kept. When their reactions changed, look again.
      const now = await db.findMany<Reaction>({ model: reactionModel, where: theirs })
      if (idsOf(now) === idsOf(rows)) {
        throw error
      }
      if (attempt >= 3) {
        throw new ReactionsError("CONFLICT", "Your reactions here kept changing while this one was saved. Try again.")
      }
    }
  }
}

/**
 * A reaction to a record deleted or moved while it was being saved could land after the record's cleanup or move ran,
 * so subject types with `checkAfterReact` check the record again, and take the reaction back if it went away, out of
 * reach, or to another organization.
 */
async function stillThere(settings: Settings, context: Context, ref: ReactionSubject, reaction: Reaction) {
  if (!settings.checkAfterReact) {
    return
  }
  const { actor, subjects } = context
  const visible = actor !== null && (await subjects.canView(actor, ref))
  const moved = visible && (await orgOf(subjects, ref, actor)) !== reaction.orgId
  if (visible && !moved) {
    return
  }
  await removePage(
    context,
    async () => context.db.findMany<Reaction>({ model: reactionModel, where: [{ field: "id", value: reaction.id }] }),
    "withdrawn",
    false
  )
  if (moved) {
    throw new ReactionsError("CONFLICT", "That record moved while your reaction was saved. Try again.")
  }
  throw new ReactionsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
}

async function unreact(config: Config, context: Context): Promise<UnreactResult> {
  const input = context.input as ReactionTarget
  settingsOf(config, input.subjectType)
  // Taking back one's own reaction needs no `canReact`, so someone who may no longer react can still undo theirs.
  const actor = await requireViewer(context, input)
  const where = [
    ...onRecord(input, await orgOf(context.subjects, input, actor)),
    { field: "userId", value: actor.userId },
    { field: "emoji", value: normalizeEmoji(input.emoji) }
  ]
  const existing = await context.db.findOne<Reaction>({ model: reactionModel, where })
  if (!existing) {
    return { reaction: null, removed: false }
  }
  const left = await context.db.count({
    model: reactionModel,
    where: [...onRecord(input, existing.orgId), { field: "emoji", value: existing.emoji }]
  })
  context.emit("reaction.removed", { ...removal(existing, "unreacted"), count: Math.max(left - 1, 0) })
  try {
    await context.db.batch(removals([existing]))
  } catch (error) {
    // Another removal, such as from another tab, took it first and reported it.
    if (await context.db.findOne<Reaction>({ model: reactionModel, where: [{ field: "id", value: existing.id }] })) {
      throw error
    }
    return { reaction: null, removed: false }
  }
  return { reaction: toUserReaction(existing), removed: true }
}

/** Removes a page of the reactions on a record that `matching` picks out, for a moderator. */
async function moderate(config: Config, context: Context, matching: readonly Where[] = []): Promise<RemovalStep> {
  const ref = context.input as ReactionSubject
  const settings = settingsOf(config, ref.subjectType)
  await requireModerator(settings.rules, context, ref)
  const where = [...onRecord(ref, await orgOf(context.subjects, ref, context.actor)), ...matching]
  return removePage(
    context,
    async (limit) => context.db.findMany<Reaction>({ model: reactionModel, where, limit }),
    "moderated"
  )
}

async function removeEmojiReactions(config: Config, context: Context): Promise<RemovalStep> {
  const { emoji } = context.input as ReactionTarget
  return moderate(config, context, [{ field: "emoji", value: normalizeEmoji(emoji) }])
}

async function removeUserReactions(config: Config, context: Context): Promise<RemovalStep> {
  const { userId } = context.input as ReactorTarget
  return moderate(config, context, [{ field: "userId", value: userId }])
}

async function removeReaction(config: Config, context: Context): Promise<RemovalStep> {
  const { emoji, userId } = context.input as UserReactionTarget
  return moderate(config, context, [
    { field: "emoji", value: normalizeEmoji(emoji) },
    { field: "userId", value: userId }
  ])
}

async function removeSubject(config: Config, context: Context): Promise<RemovalStep> {
  const input = context.input as ReactionSubject
  settingsOf(config, input.subjectType)
  const step = await removePage(context, reactionsOn(context.db, input), "subjectRemoved")
  if (step.done) {
    context.emit("subject.removed", { subjectType: input.subjectType, subjectId: input.subjectId })
  }
  return step
}

async function moveSubject(config: Config, context: Context): Promise<{ moved: number } & BulkStep> {
  const input = context.input as ReactionSubject & { toOrgId: string | null }
  const settings = settingsOf(config, input.subjectType)
  const toOrgId = input.toOrgId ?? ""
  return movePage(context, settings, input.subjectType, reactionsOn(context.db, input, toOrgId), toOrgId)
}

async function removeUser(_config: Config, context: Context): Promise<RemovalStep> {
  const input = context.input as { userId: string; orgId?: string | null }
  const where: Where[] = [
    { field: "userId", value: input.userId },
    ...(input.orgId === undefined ? [] : [{ field: "orgId", value: input.orgId ?? "" }])
  ]
  const step = await removePage(
    context,
    async (limit) => context.db.findMany<Reaction>({ model: reactionModel, where, limit }),
    "userRemoved"
  )
  if (step.done) {
    context.emit("user.removed", { userId: input.userId, orgId: input.orgId ?? null })
  }
  return step
}

/**
 * Forgets the cached lists of emoji that depend on the organization, for one organization or all, such as after a
 * workspace adds its own emoji. Each server instance keeps its own cache, so a change can take up to a minute to reach
 * the others.
 */
async function forgetEmojis(config: Config, context: Context): Promise<void> {
  const { orgId } = context.input as { orgId?: string | null }
  for (const settings of Object.values(config)) {
    settings.emojisFor.forget(orgId === undefined ? undefined : (orgId ?? ""))
  }
}

/** Someone a live updates feature sends events to, with the request they connected with. */
export interface LiveViewer {
  /** Who's connected: a signed-in user, or `null` for a signed-out visitor. */
  actor: Actor | null
  /** Their request, so a grant it carries, such as a share link, shows them the record, but not who reacted. */
  request?: Request | null | undefined
}

/**
 * Turns a server event into what each viewer's browser may see, for a live updates feature: `null` for other events and
 * for viewers who can't see the record, and no user id for viewers who may not see who reacted. Access is checked for
 * all the viewers at once, with one `canViewMany` call by the app's rules and one for the grants their requests carry.
 */
async function clientEvents(
  config: Config,
  context: Context,
  event: BetterAppsEvent,
  viewers: readonly LiveViewer[]
): Promise<(ClientReactionEvent | null)[]> {
  const none = viewers.map(() => null)
  const record = event.type === "subject.changed" || event.type === "subject.moved"
  if (
    event.feature !== "reactions" ||
    (!record && event.type !== "reaction.added" && event.type !== "reaction.removed")
  ) {
    return none
  }
  const data = event.data as ReactionEventData & { bulk?: boolean; toOrgId?: string }
  // Removals of many reactions at once reach browsers as one change of their record instead.
  if (
    data.bulk === true ||
    viewers.length === 0 ||
    !Object.hasOwn(config, data.subjectType) ||
    !context.subjects.has(data.subjectType)
  ) {
    return none
  }
  const settings = config[data.subjectType] as Settings
  const ref = { subjectType: data.subjectType, subjectId: data.subjectId }
  const signedIn = viewers.find((viewer) => viewer.actor !== null)?.actor ?? null
  // A moved record's event is for viewers in its new organization, and a reaction's for those in the reaction's own.
  const orgId = await orgOf(context.subjects, ref, signedIn)
  const expected = event.type === "subject.moved" ? data.toOrgId : data.orgId
  if (event.type !== "subject.changed" && orgId !== expected) {
    return none
  }
  const members = await context.subjects.canViewMany(viewers.map(({ actor }) => ({ ...ref, actor })))
  // A viewer's request may carry a grant, such as a share link, that shows them the record too, but not who reacted.
  const askable = viewers.flatMap((viewer, index) => (!members[index] && viewer.request ? [index] : []))
  const granted = await context.subjects.canViewMany(
    askable.map((index) => ({ ...ref, actor: viewers[index]?.actor ?? null, request: viewers[index]?.request }))
  )
  const visible = [...members]
  for (const [position, index] of askable.entries()) {
    visible[index] = granted[position] === true
  }
  if (record) {
    return visible.map((shown) => (shown ? { id: event.id, type: "subject.changed" as const, ...ref } : null))
  }
  return Promise.all(
    viewers.map(async ({ actor: viewer }, index) => {
      if (!visible[index]) {
        return null
      }
      const mine = viewer !== null && viewer.userId === data.userId
      // Only people who see the record by the app's rules are its viewers, and only they can moderate it.
      const member = viewer !== null && members[index] === true
      const named =
        mine ||
        settings.reactorVisibility === "public" ||
        (member && settings.reactorVisibility === "viewers") ||
        (member && (await moderates(settings.rules, context.subjects, viewer, ref, orgId)))
      return {
        id: event.id,
        type: event.type as ClientReactionChange["type"],
        ...ref,
        userId: named ? data.userId : null,
        emoji: data.emoji,
        ...(data.count === undefined ? {} : { count: data.count }),
        mine
      }
    })
  )
}

async function toClientEvent(config: Config, context: Context): Promise<ClientReactionEvent | null> {
  const { event, viewer, request } = context.input as {
    event: BetterAppsEvent
    viewer: Actor | null
    request?: Request | null | undefined
  }
  const [shown] = await clientEvents(config, context, event, [{ actor: viewer, request }])
  return shown ?? null
}

async function toClientEvents(config: Config, context: Context): Promise<(ClientReactionEvent | null)[]> {
  const { event, viewers } = context.input as { event: BetterAppsEvent; viewers: readonly LiveViewer[] }
  return clientEvents(config, context, event, viewers)
}

type ThreadData = { thread: { id: string; orgId: string }; commentIds?: string[] }

/** What reactions need from comments' events. Reactions never import comments. */
type CommentsData = {
  "comment.deleted": { comment: { id: string } }
  "thread.deleted": ThreadData
  "thread.moved": ThreadData & { fromOrgId: string }
}

/**
 * Cleans up after comments when reactions are set up on its threads or comments: a deleted comment or thread loses its
 * reactions, and a thread that moves to another organization takes them along. Each runs a few pages per delivery and
 * continues in later runs, so a thread of any size fits in a request.
 */
function commentHandlers(config: Config): EventHandlers<CommentsData, typeof reactionEvents> | null {
  const withReactions = (type: string) => Object.hasOwn(config, type)
  if (!withReactions(commentTypes.thread) && !withReactions(commentTypes.comment)) {
    return null
  }
  // The thread and its comments, for the subject types reactions are set up on.
  const threadRecords = (threadIds: string[], commentIds: string[]): Cleanup["records"] =>
    [
      { subjectType: commentTypes.thread, subjectIds: threadIds },
      { subjectType: commentTypes.comment, subjectIds: commentIds }
    ].filter((record) => withReactions(record.subjectType))
  return {
    "comment.deleted": async (event, context) => {
      const { comment } = event.data
      await cleanUp(config, context, { records: threadRecords([], [comment.id]) })
    },
    "thread.deleted": async (event, context) => {
      const { data } = event
      // Stops a move of the thread that's still running, even one to no organization, which can't tell a deleted thread
      // from one without an organization.
      await endTurns(context.db, { subjectType: commentTypes.thread, subjectId: data.thread.id })
      await cleanUp(config, context, { records: threadRecords([data.thread.id], data.commentIds ?? []) })
    },
    "thread.moved": async (event, context) => {
      const { data } = event
      const subject = { subjectType: commentTypes.thread, subjectId: data.thread.id }
      if (!(await takeTurn(context.db, context.subjects, { subject, toOrgId: data.thread.orgId }))) {
        return
      }
      await cleanUp(
        config,
        context,
        {
          records: threadRecords([data.thread.id], data.commentIds ?? []),
          move: { subject, fromOrgId: data.fromOrgId, toOrgId: data.thread.orgId, moveEventId: event.id }
        },
        true
      )
    }
  }
}

/**
 * Emoji reactions on records the app owns, one per person per emoji. Set up at least one subject type, such as an app's
 * `invoice` or comments' `comments.comment`; whoever can see a record sees its reactions.
 */
export function reactions<const Options extends ReactionsOptions>(options: Options) {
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
      handler: async (context) => run(config, context)
    })
  const serverAction = <Input, Output>(
    schema: StandardSchemaV1 | null,
    run: (config: Config, context: Context) => Promise<Output>
  ) => action<Input, Output, true>(schema, run, true)
  const comments = commentHandlers(config)
  const events = eventsFor((subjectType) => config[subjectType]?.reactorVisibility === "hidden")

  return setupFeature({ events }).defineFeature({
    id: "reactions",
    schema: reactionsSchema,
    usesSubjects: Object.keys(options.subjects),
    // Subscribing makes the app keep an outbox table, so reactions only subscribe when comments' records have them.
    // Cleanups after comments continue in later delivery runs through reactions' own event.
    on: comments
      ? {
          comments,
          reactions: {
            "cleanup.continued": ({ data }, context) => cleanUp(config, context, data)
          } satisfies EventHandlers<ReactionsEventData, typeof reactionEvents>
        }
      : undefined,
    options,
    http: reactionsHttp,
    actions: {
      /**
       * Lists the reactions on each of several records: every emoji, how many people used it, and whether the caller
       * did.
       *
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      listReactions: action<ListReactionsInput<Types["subjectType"]>, ReactionList>(
        inputs.listReactions,
        listReactions
      ),
      /**
       * Lists the people who reacted to a record with an emoji, the first one first.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record or who reacted.
       * @throws FORBIDDEN The caller can see the record, but not who reacted.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`, or the `cursor` isn't valid.
       */
      listReactors: action<ListReactorsInput<Types>, ReactorPage>(inputs.listReactors, listReactors),
      /**
       * Reads which emoji a record takes, how many, and who sees who reacted, such as for a picker.
       * @throws UNAUTHENTICATED The caller isn't signed in, and visitors can't see the record.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      getSettings: action<ReactionSubject<Types["subjectType"]>, ReactionSettings>(inputs.subject, getSettings),
      /**
       * Adds the caller's reaction to a record. Where each person has one reaction, it takes the place of their last
       * one.
       *
       * Reacting again with the same emoji changes nothing.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't react to this record.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`, or the record doesn't take that emoji.
       * @throws LIMIT_EXCEEDED The caller used as many emoji here as a person can, or the record has as many as it can.
       * @throws CONFLICT The caller's reactions or the record's organization changed meanwhile. Try again.
       */
      react: action<ReactionTarget<Types>, ReactResult>(inputs.target, react),
      /**
       * Takes back the caller's reaction. Taking back one that isn't there changes nothing.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      unreact: action<ReactionTarget<Types>, UnreactResult>(inputs.target, unreact),
      /**
       * Removes everyone's reactions from a record, for moderators.
       *
       * Each call removes up to 100. Call it again until `done` is `true`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller doesn't moderate this record's reactions.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      removeReactions: action<ReactionSubject<Types["subjectType"]>, RemovalStep>(inputs.subject, moderate),
      /**
       * Removes everyone's reactions with one emoji from a record, for moderators.
       *
       * Each call removes up to 100. Call it again until `done` is `true`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller doesn't moderate this record's reactions.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      removeEmojiReactions: action<ReactionTarget<Types>, RemovalStep>(inputs.target, removeEmojiReactions),
      /**
       * Removes all of one person's reactions from a record, for moderators.
       *
       * Each call removes up to 100. Call it again until `done` is `true`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller doesn't moderate this record's reactions.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      removeUserReactions: action<ReactorTarget<Types["subjectType"]>, RemovalStep>(
        inputs.reactor,
        removeUserReactions
      ),
      /**
       * Removes one person's reaction with one emoji from a record, for moderators.
       *
       * `removed` is 0 when they hadn't reacted with it, or it was removed already.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller doesn't moderate this record's reactions.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app has no reactions on this `subjectType`.
       */
      removeReaction: action<UserReactionTarget<Types>, RemovalStep>(inputs.userReaction, removeReaction),
      removeSubject: serverAction<ReactionSubject<Types["subjectType"]>, RemovalStep>(inputs.subject, removeSubject),
      moveSubject: serverAction<
        ReactionSubject<Types["subjectType"]> & { toOrgId: string | null },
        { moved: number } & BulkStep
      >(inputs.moveSubject, moveSubject),
      removeUser: serverAction<{ userId: string; orgId?: string | null | undefined }, RemovalStep>(
        inputs.removeUser,
        removeUser
      ),
      toClientEvent: serverAction<
        { event: BetterAppsEvent; viewer: Actor | null; request?: Request | null | undefined },
        ClientReactionEvent | null
      >(null, toClientEvent),
      forgetEmojis: serverAction<{ orgId?: string | null | undefined }, void>(inputs.forgetEmojis, forgetEmojis),
      toClientEvents: serverAction<
        { event: BetterAppsEvent; viewers: readonly LiveViewer[] },
        (ClientReactionEvent | null)[]
      >(null, toClientEvents)
    }
  })
}

const unchecked = <Input>(): StandardSchemaV1<Input, Input> => ({
  "~standard": { version: 1, vendor: "better-apps", validate: (value) => ({ value: value as Input }) }
})

/** The reactions feature as `reactions()` returns it. */
export type ReactionsFeature<Options extends ReactionsOptions = ReactionsOptions> = ReturnType<
  typeof reactions<Options>
>
