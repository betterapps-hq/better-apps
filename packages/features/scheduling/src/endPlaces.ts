import type { OpenBooking } from "./access.js"
import { changeEvent, logEvent, send, type Draft } from "./change.js"
import type { Engine } from "./engine.js"
import { as, loadPeopleIn, type BookedEvent, type Placed } from "./load.js"
import { aboutBooking, statusBefore } from "./messages.js"
import { clearRequest, freeEveryone, freeHosts, holdHosts, holdsWithout, setPlace, type Hold } from "./places.js"
import { setTimer } from "./timers.js"
import { toEndedBy } from "./views.js"

/** Some dates of a booking that end together. */
export type Ending = Pick<OpenBooking, "booking" | "events" | "invitationComment" | "directory"> & {
  dates: readonly BookedEvent[]
}

type How = { status: "cancelled" | "declined"; reason: string | null }

/** Some places that end in one event, and what's read before they do. */
type InOneEvent = {
  dates: readonly [BookedEvent, ...BookedEvent[]]
  /** Whether it's still on. */
  isOn: boolean
  /** How long the others in it keep its hosts' time. */
  hold: Hold
  /** Everyone who has to hear that it's over. */
  people: readonly Placed[]
}

/**
 * Whether people who came along to an event that nobody answered in time weren't told yet. A booking that needs its
 * time ends such an event and frees its hosts. The rest is for the timer of the request.
 */
const hasLeftBehind = ({ event, place }: BookedEvent): boolean =>
  event.status === "cancelled" && event.endedBy === "noAnswer" && place.status === "declined"

/** Reads what ending some places goes by, in as many queries for a year of dates as for one. */
async function readEvents(engine: Engine, all: readonly InOneEvent["dates"][]): Promise<InOneEvent[]> {
  const isOn = ([{ event, hasEnded }]: InOneEvent["dates"]) => event.status === "scheduled" || hasEnded
  const holds = await holdsWithout(
    engine,
    all.filter(isOn).map((dates) => ({ loaded: dates[0], gone: dates }))
  )
  const events = all.map((dates) => ({ dates, isOn: isOn(dates), hold: holds.get(dates[0].event.id) ?? null }))
  const isBehind = ({ dates: [first], isOn: isStillOn }: (typeof events)[number]) => !isStillOn && hasLeftBehind(first)
  const people = await loadPeopleIn(
    engine,
    events.filter((one) => (one.isOn && one.hold === null) || isBehind(one)).map(({ dates: [first] }) => first)
  )
  return events.map((one) => {
    const { event } = one.dates[0]
    const everyone = people.get(event.id) ?? []
    const isUntold = ({ place }: Placed) => place.busyFrom !== null || place.updatedAt < event.updatedAt
    return { ...one, people: isBehind(one) ? everyone.filter(isUntold) : everyone }
  })
}

/** Ends the places that some bookings have in one event. Returns who else that's the end of the event for. */
function endIn(draft: Draft, { dates, isOn, hold, people }: InOneEvent, { status, reason }: How): BookedEvent[] {
  const { by } = draft
  const [first] = dates
  const { event } = first
  const ending = { reason, endedBy: by.changedBy, endedById: by.userId }
  const places = dates.map(({ place }) => place)
  const others = people.filter(({ place }) => !places.some(({ id }) => id === place.id))
  if (isOn && hold === null) {
    // Nobody else booked this, so it's cancelled, also for the people who were asked along.
    changeEvent(draft, event, { status: "cancelled", ...ending })
  }
  if (others.length > 0) {
    freeEveryone(draft, first, others, ending, places)
  }
  if (dates.some(({ booking }) => !booking.isInvited)) {
    clearRequest(draft, first)
  }
  for (const loaded of dates) {
    const { place, booking } = loaded
    loaded.ranOut = false
    loaded.hasEnded = false
    setPlace(draft, loaded, place, { status, busyFrom: null, busyTo: null, answerBy: null, ...ending })
    logEvent(draft, event, status, { bookingId: booking.id })
  }
  if (isOn && hold !== null) {
    holdHosts(draft, first, hold)
  }
  setTimer(draft, event)
  return others.map((placed) => as(first, placed))
}

/**
 * Ends what bookings have on some dates, because it was given up or a host said no. A call that nobody else booked is
 * cancelled with it. Each booking has a message of its own.
 */
export async function endPlaces(draft: Draft, endings: readonly Ending[], how: How): Promise<void> {
  const { engine, by } = draft
  const ended = endings.map(({ dates, ...opened }) => ({
    ...opened,
    dates: dates.map((loaded) => ({
      loaded,
      before: loaded.ranOut ? { previousStatus: "pending" as const } : statusBefore(loaded)
    }))
  }))
  const byEvent = new Map<string, [BookedEvent, ...BookedEvent[]]>()
  for (const loaded of endings.flatMap(({ dates }) => dates)) {
    const known = byEvent.get(loaded.event.id)
    byEvent.set(loaded.event.id, known ? [...known, loaded] : [loaded])
  }
  const events = await readEvents(engine, [...byEvent.values()])
  freeHosts(
    draft,
    events.filter(({ isOn, hold }) => isOn && hold === null).map(({ dates: [first] }) => first)
  )
  const others = new Map(events.map((one) => [one.dates[0].event.id, endIn(draft, one, how)]))
  for (const { dates, ...opened } of ended) {
    const { directory, booking } = opened
    // Someone who was asked along hears it once, also when several bookings ended with the event.
    const along = dates.flatMap(({ loaded }) => others.get(loaded.event.id) ?? [])
    dates.forEach(({ loaded }) => others.delete(loaded.event.id))
    send(draft, `booking.${how.status}`, {
      ...aboutBooking(engine, opened, directory, dates, along),
      reason: how.reason,
      endedBy: toEndedBy(directory, booking, by.changedBy, by.userId)
    })
  }
}
