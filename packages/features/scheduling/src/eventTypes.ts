import type { Actor, SubjectRef, Where } from "better-apps"
import { placementFor, showsOneOf } from "./access.js"
import type { EventTypeHostInput } from "./callInputs.js"
import { byStaff, change, claim, create, logEventType, need, send, type Draft } from "./change.js"
import { changesIn } from "./changesIn.js"
import { checkData, keptData, withoutUndefined, type Config } from "./config.js"
import { fillPage } from "./cursor.js"
import {
  engineOf,
  findById,
  findIn,
  isPresent,
  listSize,
  membersAmong,
  orgOf,
  refuseHidden,
  requireActor,
  unique,
  type Context,
  type Engine
} from "./engine.js"
import { forbid, refuseInput } from "./errors.js"
import { waysOf, whereOf } from "./filters.js"
import { sizeOf, teamOf } from "./hosting.js"
import type { Parsed } from "./inputs.js"
import { readDirectory, type Directory } from "./load.js"
import { makeChange } from "./makeChange.js"
import { withOrgOfNamed } from "./namedOrg.js"
import { archived, paused, refuse, toBookRights, whyNotOpen, type BookRefusal } from "./notice.js"
import { pagesOf } from "./pagesOf.js"
import type { EventType, Viewer } from "./records.js"
import { hasNoEnd, readRule, writeRule } from "./recurrence.js"
import { requireResources } from "./resourceDays.js"
import { changeLinks, readResourceIds } from "./resourceLinks.js"
import { canManage, refuseOrgOfOthers, runHook, scheduleStanding } from "./rules.js"
import {
  eventTypeHostModel,
  eventTypeModel,
  scheduleModel,
  type EventSettings,
  type EventTypeSettings,
  type EventTypeHostRow,
  type EventTypeRow,
  type ScheduleRow
} from "./schema.js"
import { schedulingSubjectTypes } from "./subjectTypes.js"
import { toEventType } from "./views.js"

/** An event type with its hosts, and what the caller is to it. */
export type OpenEventType = {
  row: EventTypeRow
  hosts: EventTypeHostRow[]
  /** All of it, for the app's rules, its hooks and its messages. */
  record: EventType
  isHost: boolean
  isManager: boolean
  canBook: boolean
}

export const isStaffOf = ({ isHost, isManager }: Pick<OpenEventType, "isHost" | "isManager">) => isHost || isManager

/** Each way in which someone can see an organization's event types: public ones, their own, and what the rule says. */
export async function waysToSeeEventTypes(engine: Engine, orgId: string): Promise<Where[][]> {
  const { actor, trusted, config } = engine
  if (trusted) {
    return [[]]
  }
  const isMember = actor !== null && (await membersAmong(engine, [actor.userId], orgId)).has(actor.userId)
  const rule = config.options.canView
  const seen = rule
    ? await rule({ actor, orgId: orgId || null, type: "eventType" })
    : orgId !== "" && orgOf(actor) === orgId
  return [
    [{ field: "settings", path: "isPublic", value: true }],
    ...(isMember
      ? [[{ from: eventTypeHostModel, field: "eventTypeId", matches: [{ field: "userId", value: actor.userId }] }]]
      : []),
    ...(actor && orgId === "" ? [[{ field: "createdBy", value: actor.userId }]] : []),
    ...waysOf(seen, "eventType")
  ]
}

/** Which of some event types someone can see by the app's rules. */
export async function seenEventTypes(engine: Engine, rows: readonly EventTypeRow[]): Promise<Set<string>> {
  const isSeen = ({ settings }: EventTypeRow) => engine.trusted || settings.isPublic
  const unsure = rows.filter((row) => !isSeen(row))
  const found = await Promise.all(
    unique(unsure.map(({ orgId }) => orgId)).map(async (orgId) => {
      const ids = unsure.filter((row) => row.orgId === orgId).map(({ id }) => id)
      const matchAny = await waysToSeeEventTypes(engine, orgId)
      const pages = pagesOf(ids, listSize).map(async (value) =>
        engine.db.findMany<Pick<EventTypeRow, "id">>({
          model: eventTypeModel,
          where: [
            { field: "id", operator: "in", value },
            { field: "orgId", value: orgId }
          ],
          matchAny,
          select: ["id"]
        })
      )
      return (await Promise.all(pages)).flat()
    })
  )
  return new Set([...rows.filter(isSeen), ...found.flat()].map(({ id }) => id))
}

export async function readHosts(engine: Engine, eventTypeIds: readonly string[]): Promise<EventTypeHostRow[]> {
  const rows = await findIn<EventTypeHostRow>(engine.db, eventTypeHostModel, "eventTypeId", eventTypeIds)
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.userId < b.userId ? -1 : 1))
}

const refOf = ({ id }: Pick<EventType, "id">): SubjectRef => ({
  subjectType: schedulingSubjectTypes.eventType,
  subjectId: id
})

type KnownEventType = Pick<OpenEventType, "row" | "hosts" | "record">
type EventTypeStanding = Pick<OpenEventType, "isHost" | "isManager" | "canBook"> & { sees: boolean }

/** What the caller is to some event types: whether they host each, manage it and can book it, in the same order. */
async function standingsOf(
  engine: Engine,
  all: readonly KnownEventType[],
  seen: ReadonlySet<string>
): Promise<EventTypeStanding[]> {
  const { actor, request, config, subjects } = engine
  const { canBook, canBookWhenShared } = config.options
  const byRules = await Promise.all(
    all.map(async ({ row, hosts, record }): Promise<EventTypeStanding> => {
      const isSeen = seen.has(row.id)
      const userIds = hosts.map(({ userId }) => userId)
      const isListed = actor !== null && userIds.includes(actor.userId)
      const isHost = isListed && (await membersAmong(engine, [actor.userId], row.orgId)).has(actor.userId)
      const isManager = isSeen && (await canManage(engine, { eventType: record }, userIds))
      const isAllowed = isSeen && (!canBook || (await canBook({ actor, eventType: record })) === true)
      return { isHost, isManager, canBook: isHost || isManager || isAllowed, sees: isSeen || isHost }
    })
  )
  // A link lets someone see it, and only the app's own rule lets them book with one. All links are looked up at once.
  const others = byRules.flatMap((standing, index) =>
    standing.canBook || (standing.sees && !canBookWhenShared) ? [] : [{ standing, record: all[index]!.record }]
  )
  if (!request || others.length === 0) {
    return byRules
  }
  const visitors = await subjects.getVisitors(others.map(({ record }) => ({ ...refOf(record), actor, request })))
  await Promise.all(
    others.map(async ({ standing, record }, index) => {
      const { shares } = visitors[index]!
      const allowed = canBookWhenShared
        ? await Promise.all(shares.map(async (share) => canBookWhenShared({ actor, share, eventType: record })))
        : []
      Object.assign(standing, { canBook: allowed.includes(true), sees: standing.sees || shares.length > 0 })
    })
  )
  return byRules
}

/**
 * Reads who hosts some event types and what those use. The answer puts them together with their rows. It looks the
 * caller up along with the hosts, for when they book one.
 */
async function readParts(
  engine: Engine,
  ids: readonly string[]
): Promise<(rows: readonly EventTypeRow[]) => Promise<KnownEventType[]>> {
  const [allHosts, resourceIdsOf] = await Promise.all([
    readHosts(engine, ids),
    readResourceIds(engine.db, "eventType", ids)
  ])
  return async (rows) => {
    const directory = await readDirectory(
      engine,
      rows.length === 0 ? [] : [...allHosts.map(({ userId }) => userId), engine.actor?.userId ?? null]
    )
    return rows.map((row) => {
      const hosts = allHosts.filter(({ eventTypeId }) => eventTypeId === row.id)
      return { row, hosts, record: toEventType(row, { hosts, resourceIds: resourceIdsOf(row.id) }, directory) }
    })
  }
}

/** Opens event types for whoever can see them, in the order they're asked for. */
export async function openEventTypes(
  engine: Engine,
  eventTypeIds: readonly string[],
  /** To change it, what it has is read after its number. Otherwise a change that lands in between could be missed. */
  { isForChange = false }: { isForChange?: boolean } = {}
): Promise<OpenEventType[]> {
  const ids = unique(eventTypeIds)
  const finding = findIn<EventTypeRow>(engine.db, eventTypeModel, "id", ids)
  if (isForChange) {
    await finding
  }
  const [found, withParts] = await Promise.all([finding, readParts(engine, ids)])
  const rows = ids.map((id) => found.find((row) => row.id === id) ?? refuseHidden(engine, "event type"))
  const [seen, known] = await Promise.all([seenEventTypes(engine, rows), withParts(rows)])
  const standings = await standingsOf(engine, known, seen)
  return known.map((opened, index) => {
    const { sees, ...standing } = standings[index]!
    return sees ? { ...opened, ...standing } : refuseHidden(engine, "event type")
  })
}

export async function openEventType(
  engine: Engine,
  eventTypeId: string,
  options?: { isForChange?: boolean }
): Promise<OpenEventType> {
  const [opened] = await openEventTypes(engine, [eventTypeId], options)
  return opened ?? refuseHidden(engine, "event type")
}

/** Takes out what's only for an event type's hosts and managers. */
function show({ record, ...standing }: Pick<OpenEventType, "record" | "isHost" | "isManager">): EventType {
  return isStaffOf(standing)
    ? record
    : {
        ...record,
        ...placementFor(record),
        scheduleId: null,
        hosts: record.hosts.map((host) => ({
          ...host,
          email: null,
          timeZone: null,
          scheduleId: null,
          isFixed: null,
          group: null
        }))
      }
}

/** Why it can't be booked now, or `null` when it can. Hosts and managers aren't held to its sign-up time. */
export function whyNotOpenNow(
  { row, ...standing }: Pick<OpenEventType, "row" | "isHost" | "isManager">,
  now: Date
): BookRefusal | null {
  if (row.archivedAt !== null) {
    return archived
  }
  if (row.settings.isPaused) {
    return paused
  }
  return isStaffOf(standing) ? null : whyNotOpen(row.settings, now)
}

/** Refuses a time that has passed, and any time while an event type can't be booked. */
export function requireOpen(opened: OpenEventType, startTime: Date, now: Date): void {
  const refusal = whyNotOpenNow(opened, now)
  if (refusal) {
    refuse(refusal)
  }
  if (startTime <= now) {
    refuse({ code: "CLOSED", message: "That time has passed." })
  }
}

type ShownEventType = { eventType: EventType; viewer: Viewer }

function toShown(engine: Engine, opened: OpenEventType): ShownEventType {
  return {
    eventType: show(opened),
    viewer: {
      bookingId: null,
      role: opened.isHost ? "host" : null,
      ...toBookRights(whyNotOpenNow(opened, engine.now), { isAllowed: opened.canBook, isIn: false }),
      canJoinWaitlist: false,
      canManage: opened.isManager,
      canReschedule: false,
      canCancel: false,
      canDecide: false,
      mustAnswer: false
    }
  }
}

export async function getEventType(
  config: Config,
  context: Context,
  { eventTypeId }: Parsed<"eventType">
): Promise<ShownEventType> {
  const engine = engineOf(config, context)
  return toShown(engine, await openEventType(engine, eventTypeId))
}

const noDirectory: Directory = { users: new Map(), schedules: new Map() }

/** Whether someone can make an event type that they host themselves. */
async function canCreateIn(engine: Engine, orgId: string): Promise<boolean> {
  const { actor, config, now } = engine
  if (!actor) {
    return engine.trusted
  }
  const row: EventTypeRow = {
    id: "",
    scheduleId: null,
    orgId,
    title: "",
    settings: config.eventTypeSettings,
    metadata: config.options.metadata?.eventType ? {} : null,
    createdBy: actor.userId,
    archivedAt: null,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now
  }
  const hosts = [hostRow(engine, row, { userId: actor.userId })]
  const eventType = { ...toEventType(row, { hosts, resourceIds: [] }, noDirectory), id: null }
  return canManage(engine, { eventType }, [actor.userId])
}

export type EventTypePage = {
  eventTypes: (EventType & { viewer: Viewer })[]
  /** Whether the caller can make one that they host themselves. */
  canCreate: boolean
  cursor: string | null
}

export async function listEventTypes(
  config: Config,
  context: Context,
  asked: Parsed<"listEventTypes">
): Promise<EventTypePage> {
  const engine = engineOf(config, context)
  const { orgId, resourceId, isArchived = false, cursor, limit } = await withOrgOfNamed(engine, asked)
  const org = orgId ?? orgOf(engine.actor)
  const uses = whereOf(withoutUndefined({ resourceId }), "eventType")
  const show = async (rows: readonly EventTypeRow[]) => {
    const ids = rows.map(({ id }) => id)
    const known = await (await readParts(engine, ids))(rows)
    const standings = await standingsOf(engine, known, new Set(ids))
    return known.map((opened, index) => {
      const { eventType, viewer } = toShown(engine, { ...opened, ...standings[index]! })
      return showsOneOf(eventType, resourceId) ? { ...eventType, viewer } : null
    })
  }
  const fill = async (where: readonly Where[]) => {
    const matchAny = await waysToSeeEventTypes(engine, org)
    return fillPage({
      read: async (after, count) =>
        engine.db.findMany<EventTypeRow>({
          model: eventTypeModel,
          where: [
            { field: "orgId", value: org },
            { field: "archivedAt", operator: isArchived ? "ne" : "eq", value: null },
            ...where
          ],
          matchAny,
          sortBy: [
            { field: "createdAt", direction: "asc" },
            { field: "id", direction: "asc" }
          ],
          after: after && { createdAt: after.time, id: after.id },
          limit: count
        }),
      show,
      timeOf: ({ createdAt }) => createdAt,
      cursor,
      limit
    })
  }
  const [filled, canCreate] = await Promise.all([
    uses ? fill(uses) : { page: [], cursor: null },
    canCreateIn(engine, org)
  ])
  return { eventTypes: filled.page, canCreate, cursor: filled.cursor }
}

function hostRow({ now }: Engine, { id }: Pick<EventTypeRow, "id">, host: EventTypeHostInput): EventTypeHostRow {
  return {
    id: crypto.randomUUID(),
    eventTypeId: id,
    userId: host.userId,
    scheduleId: host.scheduleId ?? null,
    isFixed: host.isFixed ?? false,
    group: host.group ?? null,
    lastTurnAt: null,
    createdAt: now
  }
}

/** Refuses hosts who aren't in the organization, and schedules that aren't theirs or that the caller can't see. */
async function requireHosts(engine: Engine, orgId: string, hosts: readonly EventTypeHostRow[]): Promise<void> {
  const members = await membersAmong(
    engine,
    hosts.map(({ userId }) => userId),
    orgId
  )
  const schedules = await findIn<ScheduleRow>(
    engine.db,
    scheduleModel,
    "id",
    hosts.map(({ scheduleId }) => scheduleId).filter(isPresent)
  )
  await Promise.all(
    hosts.map(async ({ userId, scheduleId }, index) => {
      if (!members.has(userId)) {
        refuseInput("Every host has to be a member of the organization.", ["hosts", index, "userId"])
      }
      if (scheduleId === null) {
        return
      }
      if (!schedules.some(({ id, userId: owner }) => id === scheduleId && owner === userId)) {
        refuseInput("That isn't one of this host's schedules.", ["hosts", index, "scheduleId"])
      }
      const { canView } = await scheduleStanding(engine, { userId, orgId: null, id: scheduleId })
      if (!canView) {
        forbid("You can't see this host's schedules, so you can't pick one.")
      }
    })
  )
}

/** Refuses a schedule that isn't a location's in the same organization. */
export async function requireLocation(
  { db }: Engine,
  { orgId, scheduleId }: Pick<EventTypeRow, "orgId" | "scheduleId">
): Promise<void> {
  if (scheduleId === null) {
    return
  }
  const schedule = await findById<ScheduleRow>(db, scheduleModel, scheduleId)
  if (schedule?.userId !== null || schedule.orgId !== orgId) {
    refuseInput("That isn't the schedule of a location in this organization.", ["scheduleId"])
  }
}

/** Says which schedules an event type and its hosts point to, so one that's deleted meanwhile is refused as usual. */
function needSchedules(draft: Draft, { scheduleId }: EventTypeRow, hosts: readonly EventTypeHostRow[]): void {
  for (const id of unique([scheduleId, ...hosts.map((host) => host.scheduleId)].filter(isPresent))) {
    need(draft, scheduleModel, id)
  }
}

type SettingsInput<Settings> = {
  [Name in keyof Omit<Settings, "opensAt" | "closesAt">]?: Settings[Name] | undefined
} & {
  opensAt?: Date | null | undefined
  closesAt?: Date | null | undefined
}

/** The settings of an event type or an event with some of them changed. What's left out stays. */
export function withSettings<Settings extends Pick<EventSettings, "opensAt" | "closesAt">>(
  before: Settings,
  { opensAt, closesAt, ...others }: SettingsInput<Settings>
): Settings {
  const settings: Settings = {
    ...before,
    ...withoutUndefined(others),
    ...(opensAt === undefined ? {} : { opensAt: opensAt?.toISOString() ?? null }),
    ...(closesAt === undefined ? {} : { closesAt: closesAt?.toISOString() ?? null })
  }
  if (settings.opensAt !== null && settings.closesAt !== null && settings.closesAt <= settings.opensAt) {
    refuseInput("`closesAt` has to be after `opensAt`.", ["closesAt"])
  }
  return settings
}

/** The settings of an event type, with a rule that says how appointments repeat and not how many there are. */
function typeSettings(before: EventTypeSettings, changed: SettingsInput<EventTypeSettings>): EventTypeSettings {
  const { recurrence } = changed
  if (typeof recurrence !== "string") {
    return withSettings(before, changed)
  }
  const read = readRule(recurrence)
  if ("problem" in read) {
    return refuseInput(read.problem, ["recurrence"])
  }
  const rule = writeRule(read.rule)
  if (!hasNoEnd(rule)) {
    refuseInput("Leave out `COUNT` and `UNTIL`. Whoever books says how many times, with a `recurrenceCount`.", [
      "recurrence"
    ])
  }
  return withSettings(before, { ...changed, recurrence: rule })
}

/** Checks what the app keeps with it by the app's own schema, before the hook gets it. */
async function checkOwn<Input extends { metadata?: unknown }>({ options }: Config, input: Input): Promise<Input> {
  return { ...input, metadata: (await checkData(options.metadata?.eventType, input.metadata, "metadata")) ?? undefined }
}

function prepare(
  engine: Engine,
  { title, hosts, metadata, orgId, scheduleId = null, resourceIds = [], ...settings }: Parsed<"createEventType">,
  actor: Actor | null
): { row: EventTypeRow; hosts: EventTypeHostRow[]; resourceIds: readonly string[] } {
  const { config, now } = engine
  const row: EventTypeRow = {
    id: crypto.randomUUID(),
    orgId: orgId ?? orgOf(actor),
    title,
    scheduleId,
    settings: typeSettings(config.eventTypeSettings, settings),
    metadata: keptData(config.options.metadata?.eventType, metadata, "metadata"),
    createdBy: actor?.userId ?? null,
    archivedAt: null,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now
  }
  const named = hosts ?? (actor ? [{ userId: actor.userId }] : refuseInput("Name who hosts it.", ["hosts"]))
  return { row, hosts: named.map((host) => hostRow(engine, row, host)), resourceIds }
}

const idsOf = (hosts: readonly EventTypeHostRow[]) => hosts.map(({ userId }) => userId)

/** Refuses ways to share the bookings that go against each other, or that take more people than one event can have. */
function requireTeam({ config }: Engine, { settings }: EventTypeRow, hosts: readonly EventTypeHostRow[]): void {
  const { availabilityMethod } = settings
  hosts.forEach(({ isFixed, group }, index) => {
    if (availabilityMethod === "collective" && (isFixed || group !== null)) {
      refuseInput("Everyone attends with `collective`, so nobody is fixed or in a group.", ["hosts", index])
    }
    if (isFixed && group !== null) {
      refuseInput("A fixed host attends every time, so they can't be in a group.", ["hosts", index, "group"])
    }
  })
  const most = config.limits.hostsPerEvent
  if (sizeOf(teamOf(availabilityMethod, hosts)) > most) {
    refuseInput(`Up to ${most} hosts can attend one event.`, ["hosts"])
  }
}

export async function createEventType(
  config: Config,
  context: Context,
  asked: Parsed<"createEventType">
): Promise<{ eventType: EventType }> {
  const engine = engineOf(config, context)
  const actor = engine.trusted ? null : requireActor(engine)
  refuseOrgOfOthers(engine, asked)
  const checked = await checkOwn(config, asked)
  const wanted = prepare(engine, checked, actor)
  const record = toEventType(wanted.row, wanted, await readDirectory(engine, idsOf(wanted.hosts)))
  if (!(await canManage(engine, { eventType: { ...record, id: null } }, idsOf(wanted.hosts)))) {
    forbid("You can't make this event type.")
  }
  const input = await runHook(engine, "createEventType", checked, config.inputs.createEventType)
  const { row, hosts, resourceIds } = prepare(engine, input, actor)
  requireTeam(engine, row, hosts)
  return makeChange(
    engine,
    async (draft) => {
      const [directory] = await Promise.all([
        readDirectory(engine, idsOf(hosts)),
        requireHosts(engine, row.orgId, hosts),
        requireLocation(engine, row),
        requireResources(engine, resourceIds, row.orgId)
      ])
      const eventType = toEventType(row, { hosts, resourceIds }, directory)
      const made = create(draft, eventTypeModel, { ...row })
      hosts.forEach((host) => create(draft, eventTypeHostModel, host))
      changeLinks(draft, "eventType", row.id, { before: [], after: resourceIds })
      needSchedules(draft, row, hosts)
      logEventType(draft, made, "created")
      send(draft, "eventType.created", { eventType })
      return { eventType }
    },
    byStaff(engine)
  )
}

/** Changes who hosts an event type: takes off who isn't in the list, and adds or changes who is. */
function changeHosts(
  draft: Draft,
  { id }: EventTypeRow,
  before: readonly EventTypeHostRow[],
  after: readonly EventTypeHostRow[]
): void {
  const gone = before.filter(({ userId }) => !after.some((host) => host.userId === userId))
  if (gone.length > 0) {
    draft.first.push({
      type: "deleteMany",
      model: eventTypeHostModel,
      where: [{ field: "id", operator: "in", value: gone.map((host) => host.id) }]
    })
  }
  for (const host of after) {
    const known = before.find(({ userId }) => userId === host.userId)
    const { scheduleId, isFixed, group } = host
    if (known && (known.scheduleId !== scheduleId || known.isFixed !== isFixed || known.group !== group)) {
      change(draft, eventTypeHostModel, { ...known }, { scheduleId, isFixed, group })
    } else if (!known) {
      claim(draft, eventTypeHostModel, [
        { field: "eventTypeId", value: id },
        { field: "userId", value: host.userId }
      ])
      create(draft, eventTypeHostModel, host)
    }
  }
}

export async function updateEventType(
  config: Config,
  context: Context,
  asked: Parsed<"updateEventType">
): Promise<ShownEventType> {
  const engine = engineOf(config, context)
  const open = async () => {
    const opened = await openEventType(engine, asked.eventTypeId, { isForChange: true })
    if (!opened.isManager) {
      requireActor(engine)
      forbid("You can't change this event type.")
    }
    return opened
  }
  const before = await open()
  const checked = asked.metadata === undefined ? asked : await checkOwn(config, asked)
  const input = await runHook(engine, "updateEventType", checked, config.inputs.updateEventType, {
    eventType: before.record
  })
  await makeChange(
    engine,
    async (draft) => {
      const opened = await open()
      const { eventTypeId: _, hosts: named, title, metadata, isArchived, scheduleId, resourceIds, ...settings } = input
      const row = { ...opened.row }
      const hosts = named?.map((host) => hostRow(engine, row, host)) ?? opened.hosts
      const archivedAt = isArchived ? (row.archivedAt ?? engine.now) : null
      const update = {
        title: title ?? row.title,
        scheduleId: scheduleId === undefined ? row.scheduleId : scheduleId,
        settings: typeSettings(row.settings, settings),
        metadata:
          metadata === undefined ? row.metadata : keptData(config.options.metadata?.eventType, metadata, "metadata"),
        archivedAt: isArchived === undefined ? row.archivedAt : archivedAt
      }
      const directory = named ? await readDirectory(engine, idsOf(hosts)) : noDirectory
      const before = opened.record.resourceIds
      const after = toEventType({ ...row, ...update }, { hosts, resourceIds: resourceIds ?? before }, directory)
      const { hosts: _hosts, ...fields } = after
      const changed = [
        ...changesIn(opened.record, withoutUndefined(fields)),
        ...(named ? changesIn({ hosts: opened.record.hosts }, { hosts: after.hosts }) : [])
      ]
      if (changed.length === 0) {
        return
      }
      requireTeam(engine, { ...row, ...update }, hosts)
      if (named) {
        if (!(await canManage(engine, { eventType: after }, idsOf(hosts)))) {
          forbid("You can't give this event type to those hosts.")
        }
        await requireHosts(engine, row.orgId, hosts)
        changeHosts(draft, row, opened.hosts, hosts)
      }
      change(draft, eventTypeModel, row, { ...update, updatedAt: engine.now })
      if (row.scheduleId !== opened.row.scheduleId) {
        await requireLocation(engine, row)
      }
      if (resourceIds) {
        await requireResources(engine, resourceIds, row.orgId)
        changeLinks(draft, "eventType", row.id, { before, after: resourceIds })
      }
      needSchedules(draft, row, named ? hosts : [])
      logEventType(draft, row, "updated")
      send(draft, "eventType.updated", {
        eventType: { ...after, hosts: named ? after.hosts : opened.record.hosts, updatedAt: engine.now },
        changed
      })
    },
    byStaff(engine)
  )
  return toShown(engine, await openEventType(engine, asked.eventTypeId))
}
