// When people and resources are free, without an event type, such as to find a time and a room for a meeting.
import { busyRange, readDays, readSchedules } from "./availability.js"
import type { KnownDays } from "./change.js"
import { findIn, isPresent, membersAmong, orgOf, readVerifiedEmails, requireActor, type Engine } from "./engine.js"
import { forbid } from "./errors.js"
import { openRanges } from "./hours.js"
import { longestEvent } from "./limits.js"
import { hasRunOut } from "./load.js"
import { minute } from "./localTime.js"
import { intersect, merge, subtract, type Range } from "./ranges.js"
import type { Slot } from "./records.js"
import { freeIn, readResourcesByIds, requireResources } from "./resourceDays.js"
import { attendeeModel, type AttendeeRow } from "./schema.js"

/** Lets someone ask about themselves, and about the members and the resources of the organization they're acting in. */
export async function requireColleagues(
  engine: Engine,
  { userIds = [], resourceIds = [] }: Pick<Asked, "userIds" | "resourceIds">
): Promise<void> {
  if (engine.trusted) {
    return
  }
  const actor = requireActor(engine)
  const others = userIds.filter((userId) => userId !== actor.userId)
  if (others.length + resourceIds.length === 0) {
    return
  }
  const org = orgOf(actor)
  const members = org === "" ? new Set<string>() : await membersAmong(engine, [actor.userId, ...others], org)
  if (![actor.userId, ...others].every((userId) => members.has(userId))) {
    forbid("You can only ask about yourself, and about the members and the resources of your organization.")
  }
  await requireResources(engine, resourceIds, org)
}

/** What people booked without signing in, with an address that their provider has checked. */
async function readBookedByAddress({ db, identity, now }: Engine, userIds: readonly string[], asked: Range) {
  const emails = await readVerifiedEmails(identity, userIds)
  const owners = new Map([...emails].map(([userId, email]) => [email, userId]))
  const rows = await findIn<AttendeeRow>(db, attendeeModel, "email", owners.keys(), [
    { field: "startTime", operator: "gte", value: new Date(asked.start - longestEvent * minute) },
    { field: "startTime", operator: "lt", value: new Date(asked.end) },
    { field: "busyTo", operator: "gt", value: new Date(asked.start) }
  ])
  const booked = rows.filter((row) => !hasRunOut(row, now))
  return (userId: string) => booked.filter(({ email }) => owners.get(email ?? "") === userId)
}

/** Reads when each of some people is free: in their default hours, if they have any, with nothing on. */
export async function readFree(
  engine: Engine,
  userIds: readonly string[],
  asked: Range,
  draft?: KnownDays
): Promise<(userId: string) => Range[]> {
  const [schedulesOf, daysOf, bookedByAddress] = await Promise.all([
    readSchedules(
      engine,
      userIds.map((userId) => ({ userId, scheduleId: null }))
    ),
    readDays(engine, userIds, asked, { draft }),
    readBookedByAddress(engine, userIds, asked)
  ])
  const free = new Map(
    userIds.map((userId) => {
      const { schedule, defaultSchedule } = schedulesOf({ userId, scheduleId: null })
      const { busy } = daysOf(userId)
      const open = schedule
        ? intersect(openRanges({ schedule, defaultSchedule, hours: null }, asked), [asked])
        : [asked]
      return [userId, subtract(open, merge([...busy, ...bookedByAddress(userId).map(busyRange).filter(isPresent)]))]
    })
  )
  return (userId) => free.get(userId) ?? []
}

/** When all of some people are free. */
export async function freeRanges(
  engine: Engine,
  userIds: readonly string[],
  asked: Range,
  draft?: KnownDays
): Promise<Range[]> {
  const freeOf = await readFree(engine, userIds, asked, draft)
  return userIds.map(freeOf).reduce(intersect)
}

type Asked = {
  userIds?: readonly string[] | undefined
  resourceIds?: readonly string[] | undefined
  from: Date
  to: Date
  durationMinutes?: number | undefined
}

/** The time that some people and resources are all free, in slots of some length or as long as it is. */
export async function freeTimes(
  engine: Engine,
  { userIds = [], resourceIds = [], from, to, durationMinutes }: Asked
): Promise<Slot[]> {
  const asked = { start: from.getTime(), end: to.getTime() }
  const [people, resources] = await Promise.all([
    userIds.length === 0 ? [asked] : freeRanges(engine, userIds, asked),
    readResourcesByIds(engine, resourceIds, asked)
  ])
  const free = resources.map((days) => freeIn(days, asked)).reduce(intersect, people)
  const length = durationMinutes === undefined ? null : durationMinutes * minute
  return free
    .flatMap(({ start, end }): Range[] =>
      length === null
        ? [{ start, end }]
        : Array.from({ length: Math.floor((end - start) / length) }, (_, index) => ({
            start: start + index * length,
            end: start + (index + 1) * length
          }))
    )
    .map(({ start, end }) => ({
      startTime: new Date(start),
      endTime: new Date(end),
      eventTypeId: null,
      seatsLeft: null
    }))
}
