// What a change does to the rows of everyone in an event: when they're busy, what a host asks, and whose turn it was.
import { withBreaks } from "./availability.js"
import { change, changePlace, create, type Draft } from "./change.js"
import { findIn, isPresent, unique, type Engine } from "./engine.js"
import { isIn, type LoadedEvent } from "./load.js"
import { takeNextNumbers, takeNumber } from "./numbers.js"
import { attendeeModel, eventTypeHostModel, type AttendeeRow, type EventRow, type EventTypeHostRow } from "./schema.js"

export const hostIds = ({ hosts }: Pick<LoadedEvent, "hosts">): string[] =>
  hosts.map(({ userId }) => userId).filter(isPresent)

type NewPlace = Pick<AttendeeRow, "role" | "userId" | "email" | "bookingId" | "busyFrom" | "busyTo" | "busyNumber">

export function newRow({ id, orgId, startTime, eventTypeId }: EventRow, place: NewPlace, now: Date): AttendeeRow {
  return {
    id: crypto.randomUUID(),
    eventId: id,
    orgId,
    startTime,
    eventTypeId,
    status: "confirmed",
    answer: null,
    comment: null,
    proposedStartTime: null,
    proposedEndTime: null,
    answeredAt: null,
    requestId: null,
    answerBy: null,
    reason: null,
    endedBy: null,
    endedById: null,
    createdAt: now,
    updatedAt: now,
    ...place
  }
}

type Joining = {
  /** Their own row, when they were taken off before. */
  earlier?: AttendeeRow | undefined
  /** Until when their time is held, while the event is a request. */
  answerBy?: Date | null
}

/** Adds a host to an event. They take a number. */
export function addHost(
  draft: Draft,
  event: EventRow,
  userId: string,
  { earlier, answerBy = null }: Joining = {}
): AttendeeRow {
  const { now } = draft.engine
  const { startTime, endTime, settings, status } = event
  const busy = status === "scheduled" ? withBreaks(startTime.getTime(), endTime.getTime(), settings) : null
  const time = { busyFrom: busy && new Date(busy.start), busyTo: busy && new Date(busy.end) }
  if (!earlier) {
    const busyNumber = takeNumber(draft, userId)
    const place: NewPlace = { role: "host", bookingId: null, userId, email: null, ...time, busyNumber }
    return create(draft, attendeeModel, { ...newRow(event, place, now), answerBy })
  }
  takeNextNumbers(draft, [userId])
  changePlace(draft, earlier, { ...time, answerBy, startTime, status: "confirmed", createdAt: now })
  return earlier
}

/** Takes hosts off an event, with what they asked. Their rows only keep their number from then on. */
export function takeOffHosts(draft: Draft, loaded: LoadedEvent, userIds: readonly string[]): void {
  const isGone = ({ userId }: AttendeeRow) => userId !== null && userIds.includes(userId)
  const gone = loaded.hosts.filter(isGone)
  clearRequest(draft, { hosts: gone })
  for (const row of gone) {
    changePlace(draft, row, { status: "replaced", busyFrom: null, busyTo: null, answerBy: null })
  }
  loaded.hosts = loaded.hosts.filter((row) => !isGone(row))
}

/**
 * Sets when everyone in an event is busy, from its own times. Its hosts take a number. Whoever booked takes one when
 * they picked the time themselves.
 */
export function occupy(
  draft: Draft,
  { event, hosts, place }: LoadedEvent,
  { isByBooker }: { isByBooker: boolean }
): void {
  const { startTime, endTime, settings } = event
  const busy = withBreaks(startTime.getTime(), endTime.getTime(), settings)
  for (const host of hosts) {
    changePlace(draft, host, {
      startTime,
      busyFrom: new Date(busy.start),
      busyTo: new Date(busy.end)
    })
  }
  if (place) {
    const isBusy = isIn(place)
    changePlace(draft, place, {
      startTime,
      busyFrom: isBusy ? startTime : null,
      busyTo: isBusy ? endTime : null
    })
  }
  takeNextNumbers(draft, [...hostIds({ hosts }), ...(isByBooker && place ? [place.userId] : [])].filter(isPresent))
}

/**
 * Frees everyone in some events that end, and gives the hosts their turns back. Someone's row keeps its number, or a
 * slower change could take it and land on the same time.
 */
export function release(draft: Draft, events: readonly LoadedEvent[]): void {
  for (const { hosts, place } of events) {
    for (const row of [...hosts, ...(place ? [place] : [])]) {
      changePlace(draft, row, { busyFrom: null, busyTo: null, answerBy: null })
    }
  }
  takeTurnsBack(draft, events)
}

const turnsAtOnce = 100

/** When some hosts got the newest event of a type they still have. */
async function readTurns({ db }: Engine, eventTypeId: string, userIds: readonly string[]): Promise<Map<string, Date>> {
  const found = new Map<string, Date>()
  for (let left = userIds; left.length > 0; left = left.filter((userId) => !found.has(userId))) {
    const rows = await db.findMany<Pick<AttendeeRow, "userId" | "createdAt">>({
      model: attendeeModel,
      where: [
        { field: "userId", operator: "in", value: left },
        { field: "eventTypeId", value: eventTypeId },
        { field: "role", value: "host" },
        { field: "status", value: "confirmed" },
        { field: "eventId", matches: [{ field: "status", value: "scheduled" }] }
      ],
      sortBy: { field: "createdAt", direction: "desc" },
      limit: turnsAtOnce,
      select: ["userId", "createdAt"]
    })
    for (const { userId, createdAt } of rows) {
      if (userId !== null && !found.has(userId)) {
        found.set(userId, createdAt)
      }
    }
    if (rows.length < turnsAtOnce) {
      break
    }
  }
  return found
}

type HasTurns = Pick<EventTypeHostRow, "id" | "lastTurnAt">

/**
 * Gives some hosts a turn. They each took a number in this change, so another one that gives them a turn is worked out
 * again. It's always later than their last one, so nobody who's taking that one back can miss this.
 */
export function giveTurns(draft: Draft, rows: readonly HasTurns[]): void {
  const { now } = draft.engine
  for (const row of rows) {
    const isLater = row.lastTurnAt === null || row.lastTurnAt < now
    change(draft, eventTypeHostModel, row, { lastTurnAt: isLater ? now : new Date(row.lastTurnAt!.getTime() + 1) })
  }
}

/** Reads whose turns an event counts for: the hosts that are still on the list of its event type. */
async function readTurnRows({ db }: Engine, eventTypeId: string | null, userIds: readonly string[]) {
  return eventTypeId === null
    ? []
    : findIn<EventTypeHostRow>(db, eventTypeHostModel, "userId", userIds, [
        { field: "eventTypeId", value: eventTypeId }
      ])
}

/** Counts an event as a turn for hosts who are added to it, or who have it back. It's one from now on. */
export async function giveTurnsFor(
  draft: Draft,
  { event, hosts }: LoadedEvent,
  userIds: readonly string[]
): Promise<void> {
  const { now } = draft.engine
  for (const host of hosts.filter(({ createdAt }) => createdAt < now)) {
    if (host.userId !== null && userIds.includes(host.userId)) {
      changePlace(draft, host, { createdAt: now })
    }
  }
  giveTurns(draft, await readTurnRows(draft.engine, event.eventTypeId, userIds))
}

/**
 * Takes back the turns that some hosts had with these events, because they were cancelled or went to someone else. That's
 * worked out once it's saved, so two events that end at the same moment both count as gone.
 */
export function takeTurnsBack(
  draft: Draft,
  events: readonly LoadedEvent[],
  userIds: readonly string[] = unique(events.flatMap(hostIds))
): void {
  for (const eventTypeId of unique(events.map(({ event }) => event.eventTypeId).filter(isPresent))) {
    draft.after.push(async () => settleTurns(draft.engine, eventTypeId, userIds))
  }
}

/** Enough for a few people who cancel at once. The next time a host is picked sets their turn right in any case. */
const mostTries = 5

/** Sets the last turn of some hosts to the newest event of a type they still have, if that's earlier. */
async function settleTurns(engine: Engine, eventTypeId: string, userIds: readonly string[]): Promise<void> {
  for (let left = mostTries; left > 0; left -= 1) {
    // One after the other. A turn that's given after the rows are read changes them, so this doesn't touch them then.
    const rows = await readTurnRows(engine, eventTypeId, userIds)
    const turns = await readTurns(engine, eventTypeId, userIds)
    // Hosts who were booked together often have the same turns, and then it's one statement.
    const back = new Map<string, { ids: string[]; from: Date | null; to: Date | null }>()
    for (const { id, userId, lastTurnAt: from } of rows) {
      const to = turns.get(userId) ?? null
      if ((to?.getTime() ?? 0) < (from?.getTime() ?? 0)) {
        const key = `${from?.getTime()} ${to?.getTime()}`
        const same = back.get(key) ?? { ids: [], from, to }
        same.ids.push(id)
        back.set(key, same)
      }
    }
    const areSet = await Promise.all(
      Array.from(back.values(), async ({ ids, from, to }) => {
        const count = await engine.db.updateMany({
          model: eventTypeHostModel,
          where: [
            { field: "id", operator: "in", value: ids },
            { field: "lastTurnAt", value: from }
          ],
          update: { lastTurnAt: to }
        })
        return count === ids.length
      })
    )
    // Someone who cancelled another one can have set them first, from before this one was saved.
    if (areSet.every(Boolean)) {
      return
    }
  }
}

/** Clears what a host asked, once it's settled. */
export function clearRequest(draft: Draft, { hosts }: Pick<LoadedEvent, "hosts">): void {
  for (const host of hosts.filter(({ answer }) => answer !== null)) {
    changePlace(draft, host, {
      answer: null,
      comment: null,
      proposedStartTime: null,
      proposedEndTime: null,
      answeredAt: null
    })
  }
}
