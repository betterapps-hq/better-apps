// When people are free, without an event type, such as to find a time for a meeting.
import { readDays, readSchedules } from "./availability.js"
import { findIn, isPresent, membersAmong, orgOf, requireActor, type Engine } from "./engine.js"
import { forbid } from "./errors.js"
import { openRanges } from "./hours.js"
import { longestEvent } from "./limits.js"
import { minute } from "./localTime.js"
import { intersect, merge, subtract, type Range } from "./ranges.js"
import type { Slot } from "./records.js"
import { attendeeModel, type AttendeeRow } from "./schema.js"

/** Lets someone ask about themselves, and about the members of the organization they're acting in. */
export async function requireColleagues(engine: Engine, userIds: readonly string[]): Promise<void> {
  if (engine.trusted) {
    return
  }
  const actor = requireActor(engine)
  const others = userIds.filter((userId) => userId !== actor.userId)
  if (others.length === 0) {
    return
  }
  const org = orgOf(actor)
  const members = org === "" ? new Set<string>() : await membersAmong(engine, [actor.userId, ...others], org)
  if (![actor.userId, ...others].every((userId) => members.has(userId))) {
    forbid("You can only ask about yourself and the members of your organization.")
  }
}

/** What people booked without signing in, with an address that their provider has checked. */
async function readBookedByAddress({ db, identity }: Engine, userIds: readonly string[], asked: Range) {
  const users = identity.getUsers ? await identity.getUsers([...userIds]) : []
  const owners = new Map(
    users.flatMap(({ id, email, emailVerified }) =>
      email && emailVerified ? [[email.toLowerCase(), id] as const] : []
    )
  )
  const rows = await findIn<AttendeeRow>(db, attendeeModel, "email", owners.keys(), [
    { field: "startTime", operator: "gte", value: new Date(asked.start - longestEvent * minute) },
    { field: "startTime", operator: "lt", value: new Date(asked.end) },
    { field: "busyTo", operator: "gt", value: new Date(asked.start) }
  ])
  return (userId: string) => rows.filter(({ email }) => owners.get(email ?? "") === userId)
}

const toRange = ({ busyFrom, busyTo }: AttendeeRow): Range | null =>
  busyFrom && busyTo ? { start: busyFrom.getTime(), end: busyTo.getTime() } : null

type Asked = { userIds: readonly string[]; from: Date; to: Date; durationMinutes?: number | undefined }

/** When all of some people are free: in their default hours, if they have any, with nothing on. */
export async function freeTimes(engine: Engine, { userIds, from, to, durationMinutes }: Asked): Promise<Slot[]> {
  const asked = { start: from.getTime(), end: to.getTime() }
  const [schedulesOf, daysOf, bookedByAddress] = await Promise.all([
    readSchedules(
      engine,
      userIds.map((userId) => ({ userId, scheduleId: null }))
    ),
    readDays(engine, userIds, asked),
    readBookedByAddress(engine, userIds, asked)
  ])
  const free = userIds
    .map((userId) => {
      const { schedule, defaultSchedule } = schedulesOf({ userId, scheduleId: null })
      const { rows, outside } = daysOf(userId)
      const busy = [...rows, ...bookedByAddress(userId)].map(toRange).filter(isPresent)
      const open = schedule
        ? intersect(openRanges({ schedule, defaultSchedule, hours: null }, asked), [asked])
        : [asked]
      return subtract(open, merge([...busy, ...outside]))
    })
    .reduce(intersect)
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
    .map(({ start, end }) => ({ startTime: new Date(start), endTime: new Date(end), eventTypeId: null }))
}
