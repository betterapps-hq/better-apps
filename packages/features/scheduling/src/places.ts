// What a change does to the rows of everyone in an event: when they're busy, what a host asks, and whose turn it was.
import type { Where } from "better-apps"
import { withBreaks } from "./availability.js"
import {
  change,
  changeForEveryone,
  changeHeld,
  changePlace,
  create,
  type Draft,
  type EveryonesUpdate,
  type PlaceUpdate
} from "./change.js"
import { findIn, isPresent, unique, type Engine } from "./engine.js"
import {
  forgetOldTime,
  isIn,
  isForOne,
  isInWhole,
  isMadeByHost,
  notRunOut,
  partOfIt,
  type BookedEvent,
  type Crowd,
  type HostedEvent,
  type LoadedEvent,
  type Placed
} from "./load.js"
import { takeNextNumbers, takeNumber } from "./numbers.js"
import { pagesOf } from "./pagesOf.js"
import { attendeeModel, eventTypeHostModel, type AttendeeRow, type EventRow, type EventTypeHostRow } from "./schema.js"
import { isOnWaitlist } from "./waitlistTime.js"

export const hostIds = ({ hosts }: Pick<LoadedEvent, "hosts">): string[] =>
  hosts.map(({ userId }) => userId).filter(isPresent)

type InEvent = Pick<LoadedEvent, "event" | "series">

/**
 * When a place keeps someone busy: while the event is on, and they have the place or asked for it. A host is also busy
 * in the breaks around it. In a series that's booked as a whole, someone can say no to one date.
 */
function busyTimes(
  { event, series }: InEvent,
  { role, status, answer }: Pick<AttendeeRow, "role" | "status" | "answer">
): Pick<AttendeeRow, "busyFrom" | "busyTo"> {
  const isOn = event.status === "scheduled" && (status === "confirmed" || status === "pending")
  if (!isOn || (role === "attendee" && isInWhole({ series }) && answer === "no")) {
    return { busyFrom: null, busyTo: null }
  }
  const { startTime, endTime, settings } = event
  if (role === "attendee") {
    return { busyFrom: startTime, busyTo: endTime }
  }
  const { start, end } = withBreaks(startTime.getTime(), endTime.getTime(), settings)
  return { busyFrom: new Date(start), busyTo: new Date(end) }
}

type NewPlace = Pick<AttendeeRow, "role" | "userId" | "email" | "bookingId" | "busyNumber"> &
  Partial<Omit<AttendeeRow, "startTime" | "busyFrom" | "busyTo">>

function newRow(loaded: InEvent, place: NewPlace, now: Date): AttendeeRow {
  const { id, orgId, startTime, eventTypeId } = loaded.event
  const row: Omit<AttendeeRow, "busyFrom" | "busyTo"> = {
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
    waitNumber: null,
    requestId: null,
    answerBy: null,
    reason: null,
    endedBy: null,
    endedById: null,
    attended: null,
    createdAt: now,
    updatedAt: now,
    ...place
  }
  return { ...row, ...busyTimes(loaded, row) }
}

/** Changes a row of an event, and works out when it keeps that person busy. */
function changeRow(
  draft: Draft,
  loaded: InEvent,
  row: AttendeeRow,
  update: Partial<Omit<AttendeeRow, "busyFrom" | "busyTo">>
): void {
  const busy = busyTimes(loaded, { ...row, ...update })
  // Nobody else can have a place in what someone booked for themselves.
  const endsEvent = row.role === "host" || isForOne(loaded.event)
  changeHeld(draft, row, { ...update, ...busy }, { endsEvent })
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
  const loaded: InEvent = { event, series: null }
  if (!earlier) {
    const busyNumber = takeNumber(draft, userId)
    const place: NewPlace = { role: "host", bookingId: null, userId, email: null, busyNumber, answerBy }
    return create(draft, attendeeModel, newRow(loaded, place, now))
  }
  takeNextNumbers(draft, [userId])
  changeRow(draft, loaded, earlier, { answerBy, startTime: event.startTime, status: "confirmed", createdAt: now })
  return earlier
}

/** Takes hosts off an event, with what they asked. Their rows only keep their number from then on. */
export function takeOffHosts(draft: Draft, loaded: HostedEvent, userIds: readonly string[]): void {
  const isGone = ({ userId }: AttendeeRow) => userId !== null && userIds.includes(userId)
  const gone = loaded.hosts.filter(isGone)
  const { event } = loaded
  clearRequest(draft, { hosts: gone })
  for (const row of gone) {
    changeRow(draft, { event, series: null }, row, { status: "replaced", answerBy: null })
  }
  loaded.hosts = loaded.hosts.filter((row) => !isGone(row))
}

/** Someone's status as it changes, for how many people the event has. */
type Status = AttendeeRow["status"] | null

/** Counts someone who joins an event or a series, leaves it, or gets their yes. */
export function countIn(crowd: Crowd, before: Status, after: Status): void {
  const change = (counts: (status: Status) => boolean) => Number(counts(after)) - Number(counts(before))
  crowd.coming += change((status) => status === "confirmed")
  crowd.taken += change((status) => status !== null && isIn({ status }))
  crowd.offered += change((status) => status === "offered")
  crowd.waiting += change((status) => status === "waitlisted")
}

/**
 * Looks at who's waiting for an event, once the rest of a change is worked out. For a series as a whole, it's the
 * series.
 */
export function watch(draft: Draft, loaded: LoadedEvent): void {
  if (!isInWhole(loaded)) {
    draft.waitedFor.events.set(loaded.event.id, loaded)
  } else if (loaded.series) {
    draft.waitedFor.series.set(loaded.series.series.id, loaded.series)
  }
}

/** A series as a whole counts its own people. Its dates have the same ones. */
function count(draft: Draft, loaded: LoadedEvent, before: Status, after: Status): void {
  if (!isInWhole(loaded)) {
    countIn(loaded.crowd, before, after)
    watch(draft, loaded)
  }
}

/**
 * Changes someone's place, with when it keeps them busy, and what the event says about how many are coming. The event
 * itself has to change before.
 */
export function setPlace(
  draft: Draft,
  loaded: LoadedEvent,
  place: AttendeeRow,
  update: PlaceUpdate | (Omit<PlaceUpdate, "status"> & Pick<AttendeeRow, "status">)
): void {
  const before = place.status
  changeRow(draft, loaded, place, update)
  count(draft, loaded, before, place.status)
}

type Everyone = {
  status: readonly AttendeeRow["status"][]
  /** Those who are changed on their own, and left out here. */
  except?: readonly AttendeeRow[]
  where?: readonly Where[]
}

/**
 * Changes the rows of everyone in an event with some statuses, however many there are. It runs before the changes to
 * single rows. `people` are the ones that were read, which show the change too.
 */
function changeEveryone(
  draft: Draft,
  { event }: Pick<LoadedEvent, "event">,
  people: readonly Placed[],
  { status, except = [], where = [] }: Everyone,
  update: EveryonesUpdate
): void {
  changeForEveryone(draft, event.id, {
    where: [{ field: "status", operator: "in", value: status }, ...where],
    except: except.map(({ id }) => id),
    update
  })
  for (const { place } of people) {
    if (status.includes(place.status) && !except.includes(place)) {
      Object.assign(place, update)
    }
  }
}

/** Takes an event's hosts along to its own times. Each of them takes a number while it's on, once in a change. */
export function occupyHosts(draft: Draft, { event, hosts }: HostedEvent): void {
  for (const host of hosts) {
    changeRow(draft, { event, series: null }, host, { startTime: event.startTime })
  }
  if (event.status === "scheduled") {
    takeNextNumbers(draft, hostIds({ hosts }))
  }
}

/**
 * Takes everyone in an event along to its own times. Those who wait for a host get their place, since a host agreed to
 * the time by picking it. None of them takes a number, so an event of 1,000 people moves in as many statements as a
 * call. In a series that's booked as a whole, one date says nothing about who's in the series. So requests stay open
 * there, and someone who said no to this date stays free.
 */
export function bringEveryone(
  draft: Draft,
  loaded: LoadedEvent,
  people: readonly Placed[],
  { reason, isMoved, except = [] }: { reason: string | null; isMoved: boolean; except?: readonly AttendeeRow[] }
): void {
  const { startTime, endTime } = loaded.event
  const updatedAt = draft.engine.now
  const time = { reason, updatedAt, ...(isMoved ? forgetOldTime : {}) }
  if (isInWhole(loaded)) {
    const isComing: Where = { field: "answer", operator: "in", value: ["yes", "maybe"] }
    const coming = people.filter((one) => one.place.answer !== "no")
    changeEveryone(draft, loaded, people, { status: partOfIt }, time)
    changeEveryone(
      draft,
      loaded,
      coming,
      { status: ["confirmed", "pending"], where: [isComing] },
      { busyFrom: startTime, busyTo: endTime }
    )
    return
  }
  const place = { status: "confirmed", endedBy: null, endedById: null } as const
  const waiting = people.filter((one) => one.place.status === "pending" && !except.includes(one.place)).length
  // One that ran out is over, also when nothing has saved that yet.
  const isOpen = notRunOut(draft.engine.now)
  const everyone = {
    ...time,
    ...place,
    answerBy: loaded.hosts[0]?.answerBy ?? null,
    busyFrom: startTime,
    busyTo: endTime
  }
  if (people.some((one) => !except.includes(one.place))) {
    changeEveryone(draft, loaded, people, { status: ["confirmed", "pending"], except, where: isOpen }, everyone)
    changeEveryone(draft, loaded, people, { status: ["invited", "offered", "waitlisted"], except }, time)
  }
  loaded.crowd.coming += waiting
}

/**
 * Frees everyone in an event that ends. Their rows say they were in it, so it can come back with them. For a series
 * that's booked as a whole they're still in the series, also while they wait for a yes.
 */
export function freeEveryone(
  draft: Draft,
  loaded: LoadedEvent,
  people: readonly Placed[],
  ending: Pick<AttendeeRow, "reason" | "endedBy" | "endedById">,
  except: readonly AttendeeRow[] = []
): void {
  const updatedAt = draft.engine.now
  if (isInWhole(loaded)) {
    changeEveryone(draft, loaded, people, { status: partOfIt }, { busyFrom: null, busyTo: null, updatedAt })
    return
  }
  const free = { busyFrom: null, busyTo: null, answerBy: null, updatedAt }
  const over = { ...free, status: "cancelled", ...ending } as const
  const asking = people.filter(({ place }) => place.status === "pending" && !except.includes(place)).length
  changeEveryone(draft, loaded, people, { status: ["confirmed", "invited"], except }, free)
  // Whoever still waited never had a place, so they don't get one when it comes back.
  changeEveryone(
    draft,
    loaded,
    people,
    { status: ["pending"], except, where: [{ field: "answerBy", operator: "gt", value: draft.engine.now }] },
    over
  )
  const { crowd } = loaded
  if (people.some(({ place }) => isOnWaitlist(place.status))) {
    changeEveryone(draft, loaded, people, { status: ["offered", "waitlisted"], except }, over)
  }
  Object.assign(crowd, { taken: crowd.taken - asking - crowd.offered, offered: 0, waiting: 0, late: 0 })
}

/**
 * Frees the hosts of some events that end, and gives them their turns back. A row keeps its number, or a slower change
 * could take it and land on the same time.
 */
export function freeHosts(draft: Draft, events: readonly Pick<HostedEvent, "event" | "hosts">[]): void {
  for (const row of events.flatMap(({ hosts }) => hosts)) {
    // The event can still be on here, since it ends in the same change.
    change(draft, attendeeModel, row, { busyFrom: null, busyTo: null, answerBy: null, updatedAt: draft.engine.now })
  }
  takeTurnsBack(draft, events)
}

/**
 * How long the others in an event keep its hosts' time: for good once one of them has a place, until the last of their
 * requests is over, or not at all. Someone who was asked along doesn't, and an event that a host made is always kept.
 */
export type Hold = "forGood" | Date | null

/** An event, with the bookings that leave it. */
export type Leaving = { loaded: LoadedEvent; gone: readonly Placed[] }

/** Works out how long some events are kept without some of the bookings in them, by the event. */
export async function holdsWithout({ db, now }: Engine, all: readonly Leaving[]): Promise<Map<string, Hold>> {
  const holds = new Map<string, Hold>()
  const shared: Leaving[] = []
  for (const { loaded, gone } of all) {
    const { event, crowd } = loaded
    if (crowd.taken > gone.filter(({ place }) => isIn(place)).length && !isMadeByHost(event)) {
      shared.push({ loaded, gone })
    } else {
      holds.set(event.id, isMadeByHost(event) ? "forGood" : null)
    }
  }
  const othersIn = (some: readonly Leaving[]): Where[] => [
    { field: "eventId", operator: "in", value: some.map(({ loaded }) => loaded.event.id) },
    { field: "role", value: "attendee" },
    { field: "id", operator: "not_in", value: some.flatMap(({ gone }) => gone.map(({ place }) => place.id)) },
    { field: "bookingId", matches: [{ field: "isInvited", value: false }] }
  ]
  const kept =
    shared.length === 0
      ? []
      : await db.countGroups({
          model: attendeeModel,
          where: [...othersIn(shared), { field: "status", value: "confirmed" }],
          groupBy: ["eventId"]
        })
  const isKept = new Set(kept.map(({ group }) => group["eventId"]))
  const asked = shared.filter(({ loaded }) => !isKept.has(loaded.event.id))
  const requests =
    asked.length === 0
      ? []
      : await db.findMany<Pick<AttendeeRow, "eventId" | "answerBy">>({
          model: attendeeModel,
          where: [
            ...othersIn(asked),
            { field: "status", value: "pending" },
            { field: "answerBy", operator: "gt", value: now }
          ],
          select: ["eventId", "answerBy"]
        })
  for (const { event } of shared.map(({ loaded }) => loaded)) {
    const ends = requests.flatMap(({ eventId, answerBy }) => (eventId === event.id && answerBy ? [+answerBy] : []))
    const last = ends.length === 0 ? null : new Date(Math.max(...ends))
    holds.set(event.id, isKept.has(event.id) ? "forGood" : last)
  }
  return holds
}

/** Works out how long an event is kept without some of the bookings in it. */
export async function holdWithout(engine: Engine, loaded: LoadedEvent, gone: readonly Placed[]): Promise<Hold> {
  return (await holdsWithout(engine, [{ loaded, gone }])).get(loaded.event.id) ?? null
}

/** Keeps the time of an event's hosts, and of the people they asked along, as long as someone else needs it. */
export function holdHosts(draft: Draft, loaded: LoadedEvent, hold: Exclude<Hold, null>): void {
  const { event, hosts, crowd, place } = loaded
  const answerBy = hold === "forGood" ? null : hold
  if (isMadeByHost(event) || hosts.every((host) => host.answerBy?.getTime() === answerBy?.getTime())) {
    return
  }
  for (const host of hosts) {
    changePlace(draft, host, { answerBy })
  }
  if (crowd.coming > Number(place?.status === "confirmed")) {
    changeEveryone(draft, loaded, [], { status: ["confirmed"], except: place ? [place] : [] }, { answerBy })
  }
}

/** Adds someone's place to an event. They take a number when they have an account and picked the time themselves. */
export function addPlace(
  draft: Draft,
  loaded: LoadedEvent,
  booking: BookedEvent["booking"],
  { status, takesNumber }: { status: "confirmed" | "waitlisted" | "invited"; takesNumber: boolean }
): BookedEvent {
  const { event, hosts } = loaded
  const { now } = draft.engine
  const { userId, email } = booking
  const isNeeded = status === "confirmed" && booking.isInvited
  const row: NewPlace = {
    role: "attendee",
    bookingId: booking.id,
    userId,
    email: userId === null ? email : null,
    busyNumber: takesNumber && userId !== null ? takeNumber(draft, userId) : null,
    status,
    // Someone who was asked along is only needed while whoever booked it is.
    answerBy: isNeeded ? (hosts[0]?.answerBy ?? null) : null,
    ...(status === "invited" ? {} : { answer: "yes", answeredAt: now })
  }
  const place = create(draft, attendeeModel, newRow(loaded, row, now))
  count(draft, loaded, null, status)
  const isTheirs = !booking.isInvited && isForOne(event)
  return { ...loaded, maker: isTheirs ? { place, booking } : loaded.maker, place, booking, ahead: 0, ranOut: null }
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

type HasTurns = Pick<EventTypeHostRow, "id" | "userId" | "lastTurnAt">

/**
 * Counts events of one type as a turn for some of their hosts. They each took a number in this change, so another one
 * that gives them a turn is worked out again.
 *
 * All of them have it at one moment, which their rows in the events say as well. It's later than the last turn of each,
 * also when that was given by a change that started after this one. So nobody who's taking that one back can miss this.
 */
export function giveTurns(
  draft: Draft,
  events: readonly Pick<LoadedEvent, "hosts">[],
  rows: readonly HasTurns[],
  userIds: readonly string[] = rows.map(({ userId }) => userId)
): void {
  const turns = rows.map(({ lastTurnAt }) => (lastTurnAt?.getTime() ?? 0) + 1)
  const turn = new Date(Math.max(draft.engine.now.getTime(), ...turns))
  for (const row of rows) {
    change(draft, eventTypeHostModel, row, { lastTurnAt: turn })
  }
  for (const host of events.flatMap(({ hosts }) => hosts)) {
    const isAnother = host.createdAt.getTime() !== turn.getTime()
    if (isAnother && host.userId !== null && userIds.includes(host.userId)) {
      changePlace(draft, host, { createdAt: turn })
    }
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

/** Counts events of one type as a turn for hosts who are added to them, or who have them back. It's one from now on. */
export async function giveTurnsFor(
  draft: Draft,
  events: readonly Pick<LoadedEvent, "event" | "hosts">[],
  userIds: readonly string[]
): Promise<void> {
  const rows = await readTurnRows(draft.engine, events[0]?.event.eventTypeId ?? null, userIds)
  giveTurns(draft, events, rows, userIds)
}

/**
 * Takes back the turns that some hosts had with these events, because they were cancelled or went to someone else.
 * That's worked out once it's saved, so two events that end at the same moment both count as gone.
 */
export function takeTurnsBack(
  draft: Draft,
  events: readonly Pick<LoadedEvent, "event" | "hosts">[],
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

/** Says that everyone in an event was reached by a change that isn't about its time. */
export function touchEveryone(draft: Draft, loaded: LoadedEvent, people: readonly Placed[]): void {
  if (people.length > 0) {
    changeEveryone(draft, loaded, people, { status: partOfIt }, { updatedAt: draft.engine.now })
  }
}

/** How long an event is kept as it is now. */
export const holdOf = ({ hosts }: Pick<LoadedEvent, "hosts">): Exclude<Hold, null> => hosts[0]?.answerBy ?? "forGood"

/** Takes the next number of someone who picks a time themselves, when they have an account. */
export function takeOwnNumber(draft: Draft, place: AttendeeRow): void {
  const { userId, busyNumber } = place
  // One is enough for all their dates, and rows that take none can all be saved in one statement.
  if (userId === null || draft.numbered.has(userId)) {
    return
  }
  if (busyNumber === null) {
    changePlace(draft, place, { busyNumber: takeNumber(draft, userId) })
  } else {
    takeNextNumbers(draft, [userId])
  }
}

/** Gives someone who was asked to come their place, since they said yes. */
export function comeIn(draft: Draft, loaded: BookedEvent): void {
  const { hosts, place } = loaded
  setPlace(draft, loaded, place, { status: "confirmed", answerBy: hosts[0]?.answerBy ?? null })
  takeOwnNumber(draft, place)
}

/** Takes back the place of someone who was asked to come, or their spot on the waitlist, since they don't say yes. */
export function stayOut(draft: Draft, loaded: BookedEvent): void {
  setPlace(draft, loaded, loaded.place, { status: "invited", answerBy: null, waitNumber: null })
  loaded.ahead = 0
}

/** Says that someone's place is at the time their event has now, which they or a host picked. */
export function placeAt(
  draft: Draft,
  loaded: BookedEvent,
  { reason, isByBooker }: { reason: string | null; isByBooker: boolean }
): void {
  const { place } = loaded
  setPlace(draft, loaded, place, { ...forgetOldTime, answeredAt: isByBooker ? draft.engine.now : null, reason })
  takeOwnNumber(draft, place)
}

type Moving = {
  /** Those who were asked along. */
  people: readonly Placed[]
  /** Whether someone is part of the other event already. */
  isThere: (one: Placed) => boolean
  reason: string | null
}

/** The ids in one statement. D1 takes 100 values in it, and the rest of it has some too. */
const placesAtOnce = 80

/**
 * Takes a booking, and the people who were asked along with it, out of one event and into another. Their rows go with
 * them, so each keeps its booking and its number. Someone who's in the other one already keeps the place they have
 * there, and the one they had ends.
 */
export function movePlaces(
  draft: Draft,
  from: BookedEvent,
  to: LoadedEvent,
  { people: everyone, isThere, reason }: Moving
): BookedEvent {
  const { place, booking } = from
  const [stopping, people] = [everyone.filter(isThere), everyone.filter((one) => !isThere(one))]
  if (stopping.length > 0) {
    const ending = { reason, endedBy: draft.by.changedBy, endedById: draft.by.userId }
    const free = { busyFrom: null, busyTo: null, answerBy: null, updatedAt: draft.engine.now }
    for (const some of pagesOf(stopping, placesAtOnce)) {
      const only: Where = { field: "id", operator: "in", value: some.map((one) => one.place.id) }
      some.forEach((one) => count(draft, from, one.place.status, null))
      changeEveryone(
        draft,
        from,
        some,
        { status: partOfIt, where: [only] },
        { ...free, ...ending, status: "cancelled" }
      )
    }
  }
  const { id: eventId, startTime, endTime, settings } = to.event
  const there = { ...forgetOldTime, eventId, startTime, reason, updatedAt: draft.engine.now }
  const busy = { busyFrom: startTime, busyTo: endTime, answerBy: to.hosts[0]?.answerBy ?? null }
  for (const { status } of [place, ...people.map((one) => one.place)]) {
    count(draft, from, status, null)
    count(draft, to, null, status)
  }
  if (people.length > 0) {
    changeEveryone(draft, from, people, { status: ["confirmed"], except: [place] }, { ...there, ...busy })
    changeEveryone(draft, from, people, { status: ["invited"], except: [place] }, there)
  }
  // They take a place there themselves, whether or not this one came from a waitlist.
  changeRow(draft, to, place, { eventId, startTime, waitNumber: null })
  const isTheirs = settings.capacity === null && !isMadeByHost(to.event)
  return { ...to, place, booking, maker: isTheirs ? { place, booking } : null, ahead: 0, ranOut: null }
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
