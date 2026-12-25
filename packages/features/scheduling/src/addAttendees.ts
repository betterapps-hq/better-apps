// Giving everyone in a list a place in a class, such as last month's.
import { keptAdditionalFields } from "./additionalFields.js"
import { readAlreadyIn, readInClass } from "./alreadyIn.js"
import { sendNew } from "./booker.js"
import { logEvent, logSeries, type Draft } from "./change.js"
import { checkData, type Config } from "./config.js"
import { engineOf, unique, type Context } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { asHosts, readNamed, requireRoomFor } from "./invite.js"
import { loadAround, readDirectory, type BookedEvent, type LoadedSeries } from "./load.js"
import { addBooking } from "./newEvent.js"
import { refuse, whyNotJoin } from "./notice.js"
import { addPlace, holdHosts, hostIds } from "./places.js"
import type { Booking } from "./records.js"
import { isOn, openAndChange, readReached } from "./seriesDates.js"
import { setTimer } from "./timers.js"
import { toBooking } from "./views.js"
import { addMember, readClassDates, sendJoined, whyNotIn } from "./wholeClass.js"

type Named = Parsed<"addSeriesAttendees">["people"][number]

export type Added = { bookings: Booking[]; alreadyIn: Named[]; noRoom: Named[] }

/** What the app's form has of each person. Without it they have none, as someone who was invited. */
async function checkEach({ options }: Config, people: readonly Named[]): Promise<Named[]> {
  const checked: Named[] = []
  for (const [index, person] of people.entries()) {
    const { additionalFields: fields } = person
    const kept =
      fields === undefined
        ? undefined
        : await checkData(options.additionalFields, fields, "additionalFields", ["people", index])
    checked.push({ ...person, ...(kept ? { additionalFields: kept } : {}) })
  }
  return checked
}

/** Adds people to a class that's booked as a whole, while it has seats. */
async function addToClass(draft: Draft, loaded: LoadedSeries, people: readonly Named[]): Promise<Added> {
  const { engine } = draft
  const { config, now } = engine
  const { series, hostIds: hosts } = loaded
  const dates = await readClassDates(engine, loaded)
  const whyNot = () => whyNotIn(loaded, dates, now, { isByStaff: true })
  const closed = whyNot()
  if (closed && closed.code !== "FULL") {
    refuse(closed)
  }
  requireRoomFor(engine, people, dates, "add")
  const named = await readNamed(engine, people, series.orgId, "name")
  const [known, directory] = await Promise.all([
    readInClass(engine, series.id, [...named.map(({ booker }) => booker), ...asHosts(hosts)]),
    readDirectory(engine, [...hosts, ...dates.flatMap(hostIds)])
  ])
  asHosts(hosts).forEach(known.add)
  const added: Added = { bookings: [], alreadyIn: [], noRoom: [] }
  for (const { person, booker } of named) {
    if (known.has(booker)) {
      added.alreadyIn.push(person)
    } else if (whyNot() === null) {
      known.add(booker)
      const additionalFields = keptAdditionalFields(config, person.additionalFields)
      const booking = addBooking(draft, { ...booker, additionalFields, seriesId: series.id, status: "confirmed" })
      const events = addMember(draft, { loaded, dates }, booking, { status: "confirmed", takesNumber: false })
      const own = { booking, events, invitationComment: null }
      logSeries(draft, series, "booked", { bookingId: booking.id })
      added.bookings.push(toBooking(own, directory))
      sendJoined(draft, { ...own, directory }, "booking.confirmed", { previousStatus: null })
    } else {
      added.noRoom.push(person)
    }
  }
  return added
}

/** Adds people to every date of a class that's left and that they aren't in. Someone gets all of those, or none. */
async function addToDates(draft: Draft, loaded: LoadedSeries, people: readonly Named[]): Promise<Added> {
  const { engine } = draft
  const { config, now } = engine
  const { series } = loaded
  const { dates } = await readReached(engine, series, undefined)
  const open = dates.filter(isOn)
  if (open.length === 0) {
    refuse({ code: "CLOSED", message: "There are no dates left to book." })
  }
  requireRoomFor(engine, people, open, "add")
  const named = await readNamed(engine, people, series.orgId, "name")
  const events = await loadAround(
    engine,
    open.map(({ event }) => event)
  )
  const hosts = unique(events.flatMap(hostIds))
  const [knownIn, directory] = await Promise.all([
    readAlreadyIn(
      engine,
      events.map(({ event }) => event.id),
      [...named.map(({ booker }) => booker), ...asHosts(hosts)]
    ),
    readDirectory(engine, hosts)
  ])
  const rooms = events.map((date) => {
    const known = knownIn(date.event.id)
    asHosts(hostIds(date)).forEach(known.add)
    return { date, known }
  })
  const added: Added = { bookings: [], alreadyIn: [], noRoom: [] }
  const joined = new Set<BookedEvent["event"]>()
  for (const { person, booker } of named) {
    const missing = rooms.filter(({ known }) => !known.has(booker))
    if (missing.length === 0) {
      added.alreadyIn.push(person)
    } else if (missing.every(({ date }) => whyNotJoin(date, { now, isStaff: true }) === null)) {
      const additionalFields = keptAdditionalFields(config, person.additionalFields)
      const booking = addBooking(draft, { ...booker, additionalFields })
      const places = missing.map(({ date, known }) => {
        known.add(booker)
        joined.add(date.event)
        const place = addPlace(draft, date, booking, { status: "confirmed", takesNumber: false })
        holdHosts(draft, place, "forGood")
        return place
      })
      logSeries(draft, series, "booked", { bookingId: booking.id })
      added.bookings.push(toBooking(sendNew(draft, places, directory), directory))
    } else {
      added.noRoom.push(person)
    }
  }
  // Nobody else can take the same seats, or cancel one of the dates, while this is saved.
  joined.forEach((event) => {
    logEvent(draft, event, "booked")
    setTimer(draft, event)
  })
  return added
}

/** Gives people a place in a class, in the order of the list. It isn't held to when people can sign up. */
export async function addSeriesAttendees(
  config: Config,
  context: Context,
  asked: Parsed<"addSeriesAttendees">
): Promise<Added> {
  const engine = engineOf(config, context)
  const { result } = await openAndChange(
    engine,
    { name: "addSeriesAttendees", refusal: "Only its hosts and managers can add people." },
    asked,
    config.inputs.addSeriesAttendees,
    async (draft, { loaded }, { people }) => {
      const add = loaded.series.bookedAsWhole ? addToClass : addToDates
      return add(draft, loaded, people)
    },
    async (input) => ({ ...input, people: await checkEach(config, input.people) })
  )
  return result
}
