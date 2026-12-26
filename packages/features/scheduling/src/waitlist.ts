// Passing places on to whoever is next on a waitlist, and what happens to those who don't get one. A place goes on in
// the change that sets it free, so nobody who comes later can book it first. Only so many people are helped in one
// change. The others follow right after, and until then nobody can slip past them.
import type { Where } from "better-apps"
import { byRule, logEvent, logSeries, rowsIn, send, type Draft, type PlaceUpdate } from "./change.js"
import { groupsOf, isPresent, unique, type Engine } from "./engine.js"
import {
  wholeSeriesOf,
  endedByRule,
  forgetIfBehind,
  freeOf,
  isInWhole,
  isLeft,
  loadBookings,
  peopleIn,
  readDirectory,
  type BookedEvent,
  type Crowd,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries
} from "./load.js"
import { minute } from "./localTime.js"
import { aboutBooking, aboutConfirmed, aboutWaiting, statusBefore } from "./messages.js"
import { setPlace } from "./places.js"
import type { EndingRule, Waitlist } from "./records.js"
import { askHosts } from "./requests.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  type AttendeeRow,
  type BookingRow,
  type EventSettings
} from "./schema.js"
import { toEndedBy } from "./views.js"
import { seriesWaitlistCloses, isWaitlistClosed, waitlistCloses } from "./waitlistTime.js"
import { aheadIn, askToJoin, leftOf, setMember } from "./wholeSeries.js"

/** What's written for someone who gets a place, besides the place itself: their booking, the log and messages. */
const rowsOfEach = 4

/** How many people a change gives a place, or takes off a waitlist that closed. */
const peopleAtOnce = ({ config }: Engine, dates = 1): number =>
  Math.max(1, Math.floor(config.limits.rowsPerChange / (rowsOfEach + dates)))

/** How a place goes to someone. */
type Giving = {
  /** Whether a host gives it to them, so none has to confirm it. */
  isAgreed?: boolean | undefined
  /** What they said, when they were asked whether they still want it. */
  said?: PlaceUpdate | undefined
}

type Has = Pick<LoadedBooking, "booking" | "events" | "invitationComment">

/** What comes next for someone whose turn it is: they say yes, then a host does, and then the place is theirs. */
function nextStep(
  { waitlist, requiresConfirmation }: Pick<EventSettings, "waitlist" | "requiresConfirmation">,
  { isInvited }: Pick<BookingRow, "isInvited">,
  { isAgreed, said }: Giving
): "offered" | "pending" | "confirmed" {
  if (isAgreed) {
    return "confirmed"
  }
  if (waitlist?.mustConfirm && !said) {
    return "offered"
  }
  // A host asked them to come, so none has to agree to it again.
  return requiresConfirmation && !isInvited ? "pending" : "confirmed"
}

/** Until when a place is held for someone. It never outlasts the waitlist. */
function heldUntil({ confirmWithin }: Waitlist, closes: Date | null, now: Date): Date {
  const until = new Date(now.getTime() + confirmWithin * minute)
  return closes && closes < until ? closes : until
}

/** Waiting for a place was a yes to it, which a held place asks for again. */
const saidYes = ({ answer }: AttendeeRow, now: Date): PlaceUpdate =>
  answer === null ? { answer: "yes", answeredAt: now } : {}

const askAgain = { answer: null, answeredAt: null } as const satisfies Partial<AttendeeRow>

/** Holds places for someone until they say yes, and sets the timer that gives them to whoever is next. */
function sendOffer(draft: Draft, own: Has, directory: Directory, dates: readonly BookedEvent[], answerBy: Date): void {
  const { engine } = draft
  const about = aboutWaiting(engine, own, directory, dates)
  send(draft, "offer.expire", { bookingId: own.booking.id }, { availableAt: answerBy, isInternal: true })
  send(draft, "waitlist.offered", { ...about, answerBy })
}

/** Gives someone from the waitlist their place on some dates, or asks whoever has to confirm that first. */
export function givePlaces(
  draft: Draft,
  own: Has,
  directory: Directory,
  dates: readonly BookedEvent[],
  giving: Giving = {}
): void {
  const { engine } = draft
  const { now } = engine
  const { booking } = own
  const steps = dates.map((loaded) => ({
    loaded,
    before: statusBefore(loaded),
    step: nextStep(loaded.event.settings, booking, giving)
  }))
  for (const { loaded, step } of steps) {
    const { event, place } = loaded
    const { waitlist } = event.settings
    if (step === "offered" && waitlist) {
      const answerBy = heldUntil(waitlist, waitlistCloses(loaded), now)
      setPlace(draft, loaded, place, { status: "offered", answerBy, ...askAgain })
    } else {
      setPlace(draft, loaded, place, {
        status: "confirmed",
        answerBy: null,
        ...saidYes(place, now),
        ...giving.said
      })
    }
    loaded.ahead = 0
    logEvent(draft, event, step === "offered" ? "offered" : "promoted", { bookingId: booking.id })
  }
  const withStep = (step: ReturnType<typeof nextStep>) => steps.filter((one) => one.step === step)
  const asking = withStep("pending").map(({ loaded }) => loaded)
  askHosts(
    draft,
    asking.map((loaded) => ({ loaded, others: "forGood" as const })),
    own.events.filter((loaded) => !asking.includes(loaded))
  )

  const confirmed = withStep("confirmed")
  if (confirmed.length > 0) {
    send(draft, "booking.confirmed", aboutConfirmed(engine, own, directory, confirmed))
  }
  if (asking.length > 0) {
    const about = asking.map((loaded) => ({ loaded, before: {} }))
    send(draft, "booking.requested", aboutBooking(engine, own, directory, about))
  }
  const offered = withStep("offered").map(({ loaded }) => loaded)
  for (const [time, some] of groupsOf(offered, ({ place }) => place.answerBy?.getTime() ?? 0)) {
    sendOffer(draft, own, directory, some, new Date(time))
  }
}

/** The same for a series that's booked as a whole. */
export function giveMember(
  draft: Draft,
  loaded: LoadedSeries,
  own: Has,
  directory: Directory,
  giving: Giving = {}
): void {
  const { engine } = draft
  const { now } = engine
  const { series } = loaded
  const { booking } = own
  const events = leftOf(own, now)
  const about = aheadIn(events, now).map((date) => ({ loaded: date, before: statusBefore(date) }))
  const dates = about.map((one) => one.loaded)
  const step = nextStep(series.settings, booking, giving)
  const said = events[0] ? { ...saidYes(events[0].place, now), ...giving.said } : {}
  const type = step === "offered" ? "offered" : "promoted"
  if (step === "offered" && series.settings.waitlist) {
    const answerBy = heldUntil(series.settings.waitlist, seriesWaitlistCloses(series), now)
    setMember(draft, loaded, own, { status: "offered", answerBy }, askAgain)
    logSeries(draft, series, type, { bookingId: booking.id })
    sendOffer(draft, own, directory, dates, answerBy)
    return
  }
  setMember(draft, loaded, own, { status: "confirmed" }, said)
  if (step === "pending") {
    askToJoin(draft, loaded, own)
  }
  logSeries(draft, series, type, { bookingId: booking.id })
  if (step === "pending") {
    const asking = dates.map((date) => ({ loaded: date, before: {} }))
    send(draft, "booking.requested", aboutBooking(engine, own, directory, asking))
  } else {
    send(draft, "booking.confirmed", aboutConfirmed(engine, own, directory, about))
  }
}

/** Who waits for a place, the first one first. */
const inTurn = [
  { field: "waitNumber", direction: "asc" },
  { field: "id", direction: "asc" }
] as const

/**
 * Reads some bookings in the middle of a change, with what it did to them and their dates so far. A row that it changed
 * is the same object here, so nothing is saved from an older one. A date whose seats were counted before keeps the row
 * that was read before those. With a newer one, the change would take a number that came after what it counted.
 */
async function readInDraft(
  { engine, created, updated }: Draft,
  bookingIds: readonly string[],
  dates: ReadonlyMap<string, LoadedEvent>,
  series: LoadedSeries | null = null
): Promise<LoadedBooking[]> {
  const read = await loadBookings(engine, bookingIds, series)
  const rows = new Map<string, unknown>(
    [...updated.keys(), ...[...created.values()].flatMap((some) => [...some])].map((row) => [row.id, row])
  )
  const same = <Row extends { id: string }>(row: Row): Row => (rows.get(row.id) as Row | undefined) ?? row
  return read.map((own) => {
    const booking = same(own.booking)
    const events = own.events.map((loaded): BookedEvent => {
      const place = same(loaded.place)
      const counted = dates.get(loaded.event.id)
      const event = counted?.event ?? same(loaded.event)
      forgetIfBehind(place, event)
      const frame = counted ?? { ...loaded, hosts: loaded.hosts.map(same) }
      return { ...frame, event, place, booking, ahead: loaded.ahead, ranOut: loaded.ranOut }
    })
    return { ...own, booking, events }
  })
}

/** How many places are free for the people who are waiting. */
function placesFree(crowd: Crowd, { capacity }: Pick<EventSettings, "capacity">, closes: Date | null, now: Date) {
  return isWaitlistClosed(closes, now) ? 0 : Math.min(crowd.waiting, freeOf(crowd, capacity ?? crowd.most))
}

type FreeIn = { loaded: LoadedEvent; free: number }

/** Reads who's next for the free places on some dates, and which of the dates have more than one change gives. */
async function readNext(draft: Draft, open: readonly FreeIn[]): Promise<{ next: AttendeeRow[]; left: string[] }> {
  const { engine } = draft
  const free = new Map(open.map((one) => [one.loaded.event.id, one.free]))
  // Someone whom this change is about got their answer already.
  const known = rowsIn<AttendeeRow>(draft, attendeeModel).filter(
    ({ eventId, role }) => role === "attendee" && eventId !== null && free.has(eventId)
  )
  const most = peopleAtOnce(engine)
  const limit = open.length === 1 ? Math.min(open[0]!.free, most) : most
  const rows = await engine.db.findMany<AttendeeRow>({
    model: attendeeModel,
    where: [
      { field: "eventId", operator: "in", value: [...free.keys()] },
      { field: "role", value: "attendee" },
      { field: "status", value: "waitlisted" },
      ...(known.length === 0 ? [] : [{ field: "id", operator: "not_in" as const, value: known.map(({ id }) => id) }])
    ],
    sortBy: [...inTurn],
    limit,
    // Someone who leaves a year of dates sets one place free on each.
    ...(open.length > 1 && open.every((one) => one.free === 1) ? { distinct: "eventId" as const } : {})
  })
  const waiting = groupsOf(rows, ({ eventId }) => eventId!)
  const nextIn = (eventId: string) => (waiting.get(eventId) ?? []).slice(0, free.get(eventId))
  const isJoining = (id: string) => known.some(({ eventId, status }) => eventId === id && status === "waitlisted")
  return {
    next: [...free.keys()].flatMap(nextIn),
    left: [...free].flatMap(([id, count]) =>
      nextIn(id).length < count && (rows.length === limit || isJoining(id)) ? [id] : []
    )
  }
}

/** Gives free places on some dates to whoever is next there. Someone who gets several of them hears it once. */
async function passOnDates(draft: Draft, all: readonly LoadedEvent[]): Promise<void> {
  const { engine } = draft
  const { now } = engine
  const isOn = all.filter(({ event }) => event.status === "scheduled")
  // A change can close a waitlist too, when it moves the event or turns the waitlist off.
  const closed = isOn.filter(
    (loaded) => loaded.crowd.waiting + loaded.crowd.offered > 0 && isWaitlistClosed(waitlistCloses(loaded), now)
  )
  const open = isOn.flatMap((loaded): FreeIn[] => {
    const free = placesFree(loaded.crowd, loaded.event.settings, waitlistCloses(loaded), now)
    return free > 0 ? [{ loaded, free }] : []
  })
  const { next, left } = open.length === 0 ? { next: [], left: [] } : await readNext(draft, open)
  if (next.length > 0) {
    const dates = new Map(open.map(({ loaded }) => [loaded.event.id, loaded]))
    const isNext = new Set(next.map(({ id }) => id))
    const bookings = await readInDraft(draft, unique(next.map(({ bookingId }) => bookingId).filter(isPresent)), dates)
    const directory = await readDirectory(engine, peopleIn(bookings.flatMap(({ events }) => events)))
    for (const own of bookings) {
      const theirs = own.events.filter(({ place }) => isNext.has(place.id) && place.status === "waitlisted")
      givePlaces(draft, own, directory, theirs)
    }
  }
  const eventIds = [...closed.map(({ event }) => event.id), ...left]
  if (eventIds.length > 0) {
    send(draft, "waitlist.continue", { eventIds }, { isInternal: true })
  }
}

/** Reads who's on the waitlist of a series, in turn. */
const readWaiting = async (
  { db }: Engine,
  { series }: LoadedSeries,
  statuses: readonly BookingRow["status"][],
  limit: number
): Promise<string[]> => {
  const rows = await db.findMany<Pick<BookingRow, "id">>({
    model: bookingModel,
    where: [
      { field: "seriesId", value: series.id },
      { field: "status", operator: "in", value: statuses }
    ],
    sortBy: [...inTurn],
    limit,
    select: ["id"]
  })
  return rows.map(({ id }) => id)
}

/** How many dates of a series are ahead. Someone who gets a place has a row on each of them. */
async function countDates({ db, now }: Engine, { series }: LoadedSeries): Promise<number> {
  const where: Where[] = [
    { field: "seriesId", value: series.id },
    { field: "startTime", operator: "gt", value: now }
  ]
  const [found] = await db.countGroups({ model: eventModel, where, groupBy: ["seriesId"] })
  return found?.count ?? 0
}

/** Gives free places in a series that's booked as a whole to whoever is next. */
async function passOnSeries(draft: Draft, loaded: LoadedSeries): Promise<void> {
  const { engine } = draft
  const { series, crowd } = loaded
  if (!crowd || series.status !== "scheduled") {
    return
  }
  const more = () => send(draft, "waitlist.continue", { seriesId: series.id }, { isInternal: true })
  const closes = seriesWaitlistCloses(series)
  if (crowd.waiting + crowd.offered > 0 && isWaitlistClosed(closes, engine.now)) {
    more()
    return
  }
  const free = placesFree(crowd, series.settings, closes, engine.now)
  if (free === 0) {
    return
  }
  const most = free === 1 ? 1 : peopleAtOnce(engine, await countDates(engine, loaded))
  // Someone whom this change is about got their answer already.
  const known = new Map(rowsIn<BookingRow>(draft, bookingModel).map((row) => [row.id, row]))
  const wanted = Math.min(free, most)
  const found = await readWaiting(engine, loaded, ["waitlisted"], wanted + known.size)
  const next = found.filter((id) => !known.has(id)).slice(0, wanted)
  const bookings = await readInDraft(draft, next, new Map(), loaded)
  const directory = await readDirectory(engine, [
    ...loaded.hostIds,
    ...peopleIn(bookings.flatMap(({ events }) => events))
  ])
  for (const own of bookings) {
    if (own.booking.status === "waitlisted") {
      // Its dates show who's in the series now, with everyone who gets a place here.
      const events = own.events.map((date) => ({
        ...date,
        series: loaded,
        crowd: isLeft(date.event, engine.now) ? crowd : date.crowd
      }))
      giveMember(draft, loaded, { ...own, events }, directory)
    }
  }
  const isJoining = [...known.values()].some(
    ({ seriesId, status }) => seriesId === series.id && status === "waitlisted"
  )
  if (free > next.length && (next.length === wanted || isJoining)) {
    more()
  }
}

/**
 * Gives the places that a change sets free to whoever is next on a waitlist. Nobody did that, so core credits it to
 * nobody. A call that answers with who's in an event does this before it does.
 */
export async function passOn(draft: Draft): Promise<void> {
  const { events, series } = draft.waitedFor
  const [dates, whole] = [[...events.values()], [...series.values()]]
  const passing: Draft = { ...draft, isNobodys: true }
  await passOnDates(passing, dates)
  for (const loaded of whole) {
    await passOnSeries(passing, loaded)
  }
  events.clear()
  series.clear()
}

/** Ends what someone has on waitlists that closed, and the places that they didn't confirm in time. */
export function endWaiting(draft: Draft, own: LoadedBooking, directory: Directory): void {
  const { engine } = draft
  const { booking } = own
  const over = own.events.filter(({ ranOut }) => ranOut === "offered" || ranOut === "waitlisted")
  const byItsRule = groupsOf(over, ({ place }) => place.endedBy as EndingRule)
  const inSeries = wholeSeriesOf(own)
  for (const [rule, dates] of byItsRule) {
    const ruled = byRule(draft, rule)
    const ended = endedByRule(rule)
    if (inSeries) {
      const { status, ...ending } = ended
      setMember(ruled, inSeries, own, { status, ...ending })
      logSeries(ruled, inSeries.series, "cancelled", { bookingId: booking.id })
    }
    for (const loaded of inSeries ? [] : dates) {
      const { event, place } = loaded
      setPlace(ruled, loaded, place, ended)
      loaded.ranOut = null
      logEvent(ruled, event, "cancelled", { bookingId: booking.id })
    }
    // A series as a whole can go on after its waitlist closed, and what's over in it is no news.
    const ahead = inSeries ? aheadIn(dates, engine.now) : []
    send(ruled, "waitlist.expired", {
      ...aboutWaiting(engine, own, directory, ahead.length > 0 ? ahead : dates),
      endedBy: toEndedBy(directory, booking, rule, null)
    })
  }
}

async function endAll(draft: Draft, bookingIds: readonly string[], series: LoadedSeries | null = null): Promise<void> {
  const { engine } = draft
  const bookings = await loadBookings(engine, bookingIds, series)
  const directory = await readDirectory(engine, peopleIn(bookings.flatMap(({ events }) => events)))
  bookings.forEach((own) => endWaiting(draft, own, directory))
}

const onWaitlist = ["offered", "waitlisted"] as const

/**
 * Tells the people who are still waiting for an event that its waitlist closed, once this change is saved. In a series
 * booked as a whole they wait for the series, whichever date this is.
 */
export function tellWhoWaited(draft: Draft, loaded: LoadedEvent): void {
  const inSeries = isInWhole(loaded) ? loaded.series : null
  const { late } = inSeries?.crowd ?? loaded.crowd
  if (late > 0) {
    const on = inSeries ? { seriesId: inSeries.series.id } : { eventIds: [loaded.event.id] }
    send(draft, "waitlist.continue", on, { isInternal: true })
  }
}

/** Tells the people on the waitlists of some dates that those closed. */
export async function closeDates(draft: Draft, dates: readonly LoadedEvent[]): Promise<void> {
  const { engine } = draft
  const late = dates.filter(({ crowd }) => crowd.late > 0)
  if (late.length === 0) {
    return
  }
  const eventIds = late.map(({ event }) => event.id)
  const limit = peopleAtOnce(engine)
  const rows = await engine.db.findMany<Pick<AttendeeRow, "bookingId">>({
    model: attendeeModel,
    where: [
      { field: "eventId", operator: "in", value: eventIds },
      { field: "role", value: "attendee" },
      { field: "status", operator: "in", value: onWaitlist }
    ],
    sortBy: [...inTurn],
    limit,
    select: ["bookingId"]
  })
  await endAll(draft, unique(rows.map(({ bookingId }) => bookingId).filter(isPresent)))
  if (rows.length === limit) {
    send(draft, "waitlist.continue", { eventIds }, { isInternal: true })
  }
}

/** Tells the people on the waitlist of a series as a whole that it closed. */
export async function closeSeries(draft: Draft, loaded: LoadedSeries): Promise<void> {
  const { engine } = draft
  const limit = peopleAtOnce(engine, await countDates(engine, loaded))
  const bookingIds = await readWaiting(engine, loaded, onWaitlist, limit)
  await endAll(draft, bookingIds, loaded)
  if (bookingIds.length === limit) {
    send(draft, "waitlist.continue", { seriesId: loaded.series.id }, { isInternal: true })
  }
}
