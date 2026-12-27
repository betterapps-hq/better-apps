// When resources are open, and which events have them on.
import type { Draft } from "./change.js"
import { findIn, groupsOf, isPresent, unique, type Engine } from "./engine.js"
import { refuseInput } from "./errors.js"
import { ofEvent, startsFor } from "./filters.js"
import { openRanges } from "./hours.js"
import { intersect, merge, overlaps, subtract, type Range } from "./ranges.js"
import type { ResourceBusyTime, TakenReason } from "./records.js"
import { usesOneOf } from "./resourceLinks.js"
import {
  attendeeModel,
  eventModel,
  eventResourceModel,
  resourceModel,
  scheduleModel,
  type EventRow,
  type ResourceRow,
  type ScheduleRow
} from "./schema.js"

/** An event that has a resource on. */
export type ResourceUse = Range & {
  eventId: string
  seriesId: string | null
  title: string
  /** Whether it's a request that nobody answered in time, whose timer hasn't run yet. It doesn't take anything. */
  hasRunOut: boolean
}

/** A resource with its hours, and what it's used for around some time. */
export type ResourceDays = {
  resourceId: string
  /** `null` when it's always open. */
  schedule: ScheduleRow | null
  uses: ResourceUse[]
  /** The stretch of time that was read. */
  time: Range
}

/** What was read of some resources, by their ids: their rows, and later on what they have on. */
export type KnownResources = { rows: Map<string, ResourceRow>; days: Map<string, ResourceDays> }

const nothingKnown = (): KnownResources => ({ rows: new Map(), days: new Map() })

export const timeOf = ({ startTime, endTime }: Pick<EventRow, "startTime" | "endTime">): Range => ({
  start: startTime.getTime(),
  end: endTime.getTime()
})

async function readRows({ db }: Engine, resourceIds: readonly string[], { rows }: KnownResources): Promise<void> {
  const unread = resourceIds.filter((id) => !rows.has(id))
  const found = await findIn<ResourceRow>(db, resourceModel, "id", unread)
  found.forEach((row) => rows.set(row.id, row))
}

/** Refuses a resource that isn't in an organization. */
export async function requireResources(
  engine: Engine,
  resourceIds: readonly string[],
  orgId: string,
  known = nothingKnown()
): Promise<void> {
  await readRows(engine, resourceIds, known)
  if (!resourceIds.every((id) => known.rows.get(id)?.orgId === orgId)) {
    refuseInput("That isn't a resource of this organization.", ["resourceIds"])
  }
}

const isOneOf = (field: string, values: readonly string[]) =>
  values.length === 1 ? { field, value: values[0]! } : { field, operator: "in" as const, value: values }

const useFields = ["id", "seriesId", "title", "startTime", "endTime"] as const

/** What an event takes of the resources that it uses. */
export const usedBy = (event: Pick<EventRow, (typeof useFields)[number]>, hasRunOut = false): ResourceUse => ({
  ...timeOf(event),
  eventId: event.id,
  seriesId: event.seriesId,
  title: event.title,
  hasRunOut
})

/**
 * Finds what has some resources on in a stretch of time. The database goes through what the organization has on then, so
 * it never reads everything that a room was ever used for.
 *
 * A change reads this in order, with whether an event is on after everything that says a request is over. One that ends
 * in between would look like one that someone said yes to otherwise, and nobody could have its room.
 */
async function readUses(
  { db, now }: Engine,
  resourceIds: readonly string[],
  orgIds: readonly string[],
  time: Range,
  { isInOrder }: { isInOrder: boolean }
): Promise<(resourceId: string) => ResourceUse[]> {
  const inTime = [isOneOf("orgId", orgIds), ...startsFor(time)]
  const isLate = { field: "answerBy", operator: "lte" as const, value: now }
  // The hosts of a request keep their time as long as anyone else has a place in it, or can still get one.
  const readingOver = db.findMany<{ eventId: string }>({
    model: attendeeModel,
    where: [
      ofEvent({
        from: attendeeModel,
        field: "eventId",
        matches: [...inTime, { field: "status", value: "pending" }, isLate]
      }),
      { field: "role", value: "host" },
      { field: "status", value: "confirmed" },
      isLate
    ],
    select: ["eventId"]
  })
  if (isInOrder) {
    await readingOver
  }
  const [events, over] = await Promise.all([
    db.findMany<Pick<EventRow, (typeof useFields)[number]>>({
      model: eventModel,
      where: [
        ...inTime,
        { field: "endTime", operator: "gt", value: new Date(time.start) },
        { field: "status", value: "scheduled" },
        usesOneOf("event", resourceIds)
      ],
      select: useFields
    }),
    readingOver
  ])
  const overIds = new Set(over.map(({ eventId }) => eventId))
  const uses = events.map((event) => usedBy(event, overIds.has(event.id)))
  if (resourceIds.length === 1) {
    return () => uses
  }
  const links = await findIn<{ eventId: string; resourceId: string }>(
    db,
    eventResourceModel,
    "eventId",
    uses.map(({ eventId }) => eventId),
    [{ field: "resourceId", operator: "in", value: resourceIds }],
    ["eventId", "resourceId"]
  )
  const byEvent = groupsOf(links, ({ eventId }) => eventId)
  return (resourceId) =>
    uses.filter(({ eventId }) => byEvent.get(eventId)?.some((link) => link.resourceId === resourceId))
}

const isIn = (time: Range, whole: Range) => whole.start <= time.start && time.end <= whole.end

/**
 * Reads the hours of some resources, and what they have on around a stretch of time. A change passes what it `known`s,
 * and takes the number of each. So for a change the number is read first, and what it goes by after that, once.
 */
export async function readResources(
  engine: Engine,
  resourceIds: readonly string[],
  { orgIds, time, known }: { orgIds: readonly string[]; time: Range; known?: KnownResources | undefined }
): Promise<ReadonlyMap<string, ResourceDays>> {
  const found = known ?? nothingKnown()
  const unread = unique(resourceIds).filter((id) => {
    const before = found.days.get(id)
    return !before || !isIn(time, before.time)
  })
  if (unread.length === 0) {
    return found.days
  }
  const readingRows = readRows(engine, unread, found)
  if (known) {
    await readingRows
  }
  const readHours = async () => {
    await readingRows
    const scheduleIds = unread.map((id) => found.rows.get(id)?.scheduleId).filter(isPresent)
    return findIn<ScheduleRow>(engine.db, scheduleModel, "id", scheduleIds)
  }
  const [schedules, usesOf] = await Promise.all([
    readHours(),
    readUses(engine, unread, orgIds, time, { isInOrder: known !== undefined })
  ])
  for (const resourceId of unread) {
    const scheduleId = found.rows.get(resourceId)?.scheduleId
    const schedule = schedules.find(({ id }) => id === scheduleId) ?? null
    found.days.set(resourceId, { resourceId, schedule, uses: usesOf(resourceId), time })
  }
  return found.days
}

/** Reads some resources for someone who can ask about them, whatever organization they're in. */
export async function readResourcesByIds(
  engine: Engine,
  resourceIds: readonly string[],
  time: Range
): Promise<ResourceDays[]> {
  const known = nothingKnown()
  await readRows(engine, resourceIds, known)
  const rows = resourceIds.map(
    (id) => known.rows.get(id) ?? refuseInput("That resource doesn't exist.", ["resourceIds"])
  )
  const orgIds = unique(rows.map(({ orgId }) => orgId))
  const days = await readResources(engine, resourceIds, { orgIds, time, known })
  return resourceIds.map((id) => days.get(id)).filter(isPresent)
}

/** What some uses take, in as few ranges as possible. */
export const takenBy = (uses: readonly ResourceUse[]): Range[] => merge(uses.filter((use) => !use.hasRunOut))

/** When a resource is open in a stretch of time. */
const openIn = ({ schedule }: Pick<ResourceDays, "schedule">, time: Range): Range[] =>
  schedule === null ? [time] : intersect(openRanges({ schedule, defaultSchedule: null, hours: null }, time), [time])

/** When a resource is open and nothing has it on. */
export const freeIn = (days: ResourceDays, time: Range): Range[] => subtract(openIn(days, time), takenBy(days.uses))

/** What stands in the way of using a resource at a time. */
export type InTheWay = {
  resourceId: string
  /** When it's closed. */
  closed: Range[]
  /** What has it on. */
  uses: ResourceUse[]
}

/** What's in the way of using a resource at a time, or `null` when it's free. */
export function inTheWayOf({ resourceId, schedule, uses }: Omit<ResourceDays, "time">, time: Range): InTheWay | null {
  const closed = subtract([time], openIn({ schedule }, time))
  const others = uses.filter((use) => !use.hasRunOut && overlaps(use, time))
  return closed.length + others.length === 0 ? null : { resourceId, closed, uses: others }
}

/** What's in the way, as the times at which something is. */
export const toBusyTimes = ({ closed, uses }: InTheWay): Omit<ResourceBusyTime, "resourceId">[] => [
  ...uses.map(({ start, end, eventId, seriesId, title }) => ({
    startTime: new Date(start),
    endTime: new Date(end),
    reason: "taken" as const,
    eventId,
    seriesId,
    title
  })),
  ...closed.map(({ start, end }) => ({
    startTime: new Date(start),
    endTime: new Date(end),
    reason: "closed" as const,
    eventId: null,
    seriesId: null,
    title: null
  }))
]

const whyTaken: { [Reason in TakenReason]: string } = {
  taken: "Another event has this resource at that time.",
  closed: "This resource is closed at that time."
}

/**
 * Says which resources aren't free for a date, by its event or its start, so an app can offer others. Someone who only
 * books can't pick any, and may not know where it is, so they're told nothing about them.
 */
export const issuesOf = (date: string, inTheWay: readonly InTheWay[], { by }: Pick<Draft, "by">) =>
  by.changedBy === "attendee"
    ? []
    : inTheWay.map(({ resourceId, uses }) => {
        const reason: TakenReason = uses.length > 0 ? "taken" : "closed"
        return { message: whyTaken[reason], path: [date, resourceId], reason }
      })
