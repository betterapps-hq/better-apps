// Asking people to come to an event, or to every date of a series that's ahead.
import { openEvent } from "./access.js"
import { readAlreadyIn, readInSeries } from "./alreadyIn.js"
import { byStaff, logEvent, logSeries, send, type Draft } from "./change.js"
import { requireStaffOf } from "./changeEvent.js"
import type { Config } from "./config.js"
import { engineOf, unique, type Context, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { isInWhole, loadAround, readDirectory, type BookedEvent, type LoadedSeries } from "./load.js"
import { makeChange } from "./makeChange.js"
import { aboutBooking } from "./messages.js"
import { addBooking, toBooker, type Booker } from "./newEvent.js"
import { hasStarted, refuse } from "./notice.js"
import { addPlace, hostIds } from "./places.js"
import type { Booking } from "./records.js"
import { requireMembers, runHook } from "./rules.js"
import { isOn, openAndChange, readReached } from "./seriesDates.js"
import { toBooking, toEvent } from "./views.js"
import { addMember, aheadIn, readSeriesDates, whyNotIn } from "./wholeSeries.js"

type Named = Parsed<"invite">["people"][number]
type Added = Parsed<"addSeriesAttendees">["people"][number]

export type Invited = { bookings: Booking[]; alreadyIn: Named[] }

/** Finds out who each person is, by their account or as they were typed. */
export async function readNamed<Person extends Named | Added>(
  engine: Engine,
  people: readonly Person[],
  orgId: string,
  instead: "address" | "name" = "address"
): Promise<{ person: Person; booker: Booker }[]> {
  const userIds = people.flatMap((one) => ("userId" in one ? [one.userId] : []))
  if (userIds.length > 0 && orgId === "" && !engine.trusted) {
    forbid(`Without an organization, only the app's server can name someone's account. Use their ${instead} instead.`)
  }
  const [known] = await Promise.all([
    readDirectory(engine, userIds),
    requireMembers(engine, userIds, orgId, {
      message: `They have to be members of the organization. Use their ${instead} instead.`,
      pathOf: (userId) => ["people", people.findIndex((one) => "userId" in one && one.userId === userId)]
    })
  ])
  return people.map((person) => {
    const booker =
      "userId" in person
        ? toBooker(known, person.userId)
        : { userId: null, name: person.name ?? null, email: person.email ?? null, timeZone: null }
    const timeZone = "timeZone" in person ? person.timeZone : undefined
    return { person, booker: { ...booker, timeZone: timeZone ?? booker.timeZone } }
  })
}

/** Refuses more people than one change can give a place on some dates. One person always fits. */
export function requireRoomFor(
  { config }: Engine,
  people: readonly unknown[],
  dates: readonly unknown[],
  doing: "invite" | "add"
): void {
  const most = Math.max(1, Math.floor(config.limits.rowsPerChange / Math.max(1, dates.length)))
  if (people.length > most) {
    refuseInput(`With ${dates.length} dates, one call can ${doing} up to ${most} people.`, ["people"])
  }
}

export const asHosts = (userIds: readonly string[]) => userIds.map((userId) => ({ userId, email: null }))

export async function invite(config: Config, context: Context, asked: Parsed<"invite">): Promise<Invited> {
  const engine = engineOf(config, context)
  const { eventId } = asked
  const open = async () => {
    const opened = await openEvent(engine, eventId)
    requireStaffOf(engine, opened, "Only its hosts and managers can invite people.")
    return opened
  }
  const before = await open()
  const { people, comment = null } = await runHook(engine, "invite", asked, config.inputs.invite, {
    event: toEvent(before.loaded, before.directory)
  })
  const named = await readNamed(engine, people, before.loaded.event.orgId)

  let first: typeof before | null = before
  return makeChange(
    engine,
    async (draft) => {
      const { loaded, directory } = first ?? (await open())
      first = null
      const { event } = loaded
      if (event.status === "cancelled") {
        throw new SchedulingError("CONFLICT", "This event was cancelled.")
      }
      if (isInWhole(loaded)) {
        throw new SchedulingError("CONFLICT", "This series is booked as a whole. Invite people with `inviteToSeries`.")
      }
      if (hasStarted(loaded, engine.now)) {
        refuse({ code: "CLOSED", message: "This has already started." })
      }
      const bookers = named.map(({ booker }) => booker)
      const hosts = asHosts(hostIds(loaded))
      const known = (await readAlreadyIn(engine, [event.id], [...bookers, ...hosts]))(event.id)
      hosts.forEach(known.add)
      const alreadyIn: Named[] = []
      const bookings: Booking[] = []
      for (const { person, booker } of named) {
        if (known.has(booker)) {
          alreadyIn.push(person)
          continue
        }
        known.add(booker)
        const booking = addBooking(draft, { ...booker, isInvited: true })
        const invited = addPlace(draft, loaded, booking, { status: "invited", takesNumber: false })
        logEvent(draft, event, "invited", { bookingId: booking.id, details: comment === null ? null : { comment } })
        const one = { booking, events: [invited], invitationComment: comment }
        bookings.push(toBooking(one, directory))
        send(draft, "attendee.invited", {
          ...aboutBooking(engine, one, directory, [{ loaded: invited, before: {} }]),
          comment
        })
      }
      return { bookings, alreadyIn }
    },
    byStaff(engine)
  )
}

/**
 * Asks people to join a series that's booked as a whole. They get a row on each of its dates, and a seat with their
 * yes.
 */
async function inviteToWhole(
  draft: Draft,
  loaded: LoadedSeries,
  people: readonly Named[],
  comment: string | null
): Promise<Invited> {
  const { engine } = draft
  const { series, hostIds: hosts } = loaded
  const dates = await readSeriesDates(engine, loaded)
  const refusal = whyNotIn(loaded, dates, engine.now, { isByStaff: true })
  if (refusal && refusal.code !== "FULL") {
    refuse(refusal)
  }
  requireRoomFor(engine, people, dates, "invite")
  const named = await readNamed(engine, people, series.orgId)
  const [known, directory] = await Promise.all([
    readInSeries(engine, series.id, [...named.map(({ booker }) => booker), ...asHosts(hosts)]),
    readDirectory(engine, [...hosts, ...dates.flatMap(hostIds)])
  ])
  asHosts(hosts).forEach(known.add)
  const alreadyIn: Named[] = []
  const bookings: Booking[] = []
  for (const { person, booker } of named) {
    if (known.has(booker)) {
      alreadyIn.push(person)
      continue
    }
    known.add(booker)
    const booking = addBooking(draft, { ...booker, isInvited: true, seriesId: series.id, status: "invited" })
    const events = addMember(draft, { loaded, dates }, booking, { status: "invited", takesNumber: false })
    logSeries(draft, series, "invited", { bookingId: booking.id, details: comment === null ? null : { comment } })
    const one = { booking, events, invitationComment: comment }
    bookings.push(toBooking(one, directory))
    const ahead = aheadIn(events, engine.now).map((date) => ({ loaded: date, before: {} }))
    send(draft, "attendee.invited", { ...aboutBooking(engine, one, directory, ahead), comment })
  }
  return { bookings, alreadyIn }
}

/**
 * Asks people to come to every date of a series that's ahead, or to those from one of them on. Each has one booking for
 * all of them, apart from the dates they're in already.
 */
export async function inviteToSeries(
  config: Config,
  context: Context,
  asked: Parsed<"inviteToSeries">
): Promise<Invited> {
  const engine = engineOf(config, context)
  const { result } = await openAndChange(
    engine,
    { name: "inviteToSeries", refusal: "Only its hosts and managers can invite people." },
    asked,
    config.inputs.inviteToSeries,
    async (draft, { loaded: known }, { fromEventId, people, comment = null }): Promise<Invited> => {
      const { series } = known
      if (series.bookedAsWhole) {
        if (fromEventId !== undefined) {
          throw new SchedulingError("CONFLICT", "This series is booked as a whole, so people are invited to all of it.")
        }
        return inviteToWhole(draft, known, people, comment)
      }
      const { dates } = await readReached(engine, series, fromEventId)
      const open = dates.filter(isOn)
      if (open.length === 0) {
        refuse(
          dates.length === 0
            ? { code: "CLOSED", message: "Every date of this has started." }
            : { code: "CONFLICT", message: "Every date that's ahead was cancelled." }
        )
      }
      requireRoomFor(engine, people, open, "invite")
      const named = await readNamed(engine, people, series.orgId)
      const bookers = named.map(({ booker }) => booker)
      const events = await loadAround(
        engine,
        open.map(({ event }) => event)
      )
      const everyHost = unique(events.flatMap(hostIds))
      const [knownIn, directory] = await Promise.all([
        readAlreadyIn(
          engine,
          events.map(({ event }) => event.id),
          [...bookers, ...asHosts(everyHost)]
        ),
        readDirectory(engine, everyHost)
      ])
      const rooms = events.map((loaded) => {
        const known = knownIn(loaded.event.id)
        asHosts(hostIds(loaded)).forEach(known.add)
        return { loaded, known }
      })

      const alreadyIn: Named[] = []
      const bookings: Booking[] = []
      const invitedTo = new Set<BookedEvent["event"]>()
      for (const { person, booker } of named) {
        const missing = rooms.filter(({ known }) => !known.has(booker))
        if (missing.length === 0) {
          alreadyIn.push(person)
          continue
        }
        const booking = addBooking(draft, { ...booker, isInvited: true })
        const invited = missing.map(({ loaded, known }) => {
          known.add(booker)
          invitedTo.add(loaded.event)
          return addPlace(draft, loaded, booking, { status: "invited", takesNumber: false })
        })
        logSeries(draft, series, "invited", {
          bookingId: booking.id,
          details: comment === null ? null : { comment }
        })
        const one = { booking, events: invited, invitationComment: comment }
        bookings.push(toBooking(one, directory))
        send(draft, "attendee.invited", {
          ...aboutBooking(
            engine,
            one,
            directory,
            invited.map((date) => ({ loaded: date, before: {} }))
          ),
          comment
        })
      }
      // Nobody else can invite the same people to one of the dates, or cancel it, while this is saved.
      invitedTo.forEach((event) => logEvent(draft, event, "invited"))
      return { bookings, alreadyIn }
    }
  )
  return result
}
