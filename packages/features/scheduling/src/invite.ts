import { openEvent } from "./access.js"
import { byStaff, logEvent, makeChange, send } from "./change.js"
import { requireStaffOf } from "./changeEvent.js"
import type { Config } from "./config.js"
import { engineOf, findIn, isPresent, type Context, type Engine } from "./engine.js"
import { forbid, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { partOfIt, readDirectory, type LoadedEvent } from "./load.js"
import { aboutBooking } from "./messages.js"
import { addBooking, toBooker, type Booker } from "./newEvent.js"
import { hasStarted, refuse } from "./notice.js"
import { addPlace, hostIds } from "./places.js"
import type { Booking } from "./records.js"
import { requireMembers, runHook } from "./rules.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"
import { toBooking, toEvent } from "./views.js"

type Named = Parsed<"invite">["people"][number]

/** Finds out who of some people has a place in an event already, or was asked to come, by their account or address. */
async function readAlreadyIn(
  { db }: Engine,
  { event }: LoadedEvent,
  people: readonly Booker[]
): Promise<{ userIds: Set<string | null>; emails: Set<string | null> }> {
  const inEvent = [
    { field: "eventId", value: event.id },
    { field: "role", value: "attendee" },
    { field: "status", operator: "in" as const, value: partOfIt }
  ]
  const [places, bookings] = await Promise.all([
    findIn<Pick<AttendeeRow, "userId">>(
      db,
      attendeeModel,
      "userId",
      people.map(({ userId }) => userId).filter(isPresent),
      inEvent,
      ["userId"]
    ),
    findIn<Pick<BookingRow, "email">>(
      db,
      bookingModel,
      "email",
      people.map(({ email }) => email).filter(isPresent),
      [{ from: attendeeModel, field: "bookingId", matches: inEvent }],
      ["email"]
    )
  ])
  return {
    userIds: new Set(places.map(({ userId }) => userId)),
    emails: new Set(bookings.map(({ email }) => email))
  }
}

export async function invite(
  config: Config,
  context: Context,
  asked: Parsed<"invite">
): Promise<{ bookings: Booking[]; alreadyIn: Named[] }> {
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
  const { orgId } = before.loaded.event
  const userIds = people.flatMap((one) => ("userId" in one ? [one.userId] : []))
  if (userIds.length > 0 && orgId === "" && !engine.trusted) {
    forbid("Without an organization, only the app's server can invite someone's account. Use their address instead.")
  }
  await requireMembers(engine, userIds, orgId, {
    message: "They have to be members of the organization. Use their address instead.",
    path: ["people"]
  })
  const known = await readDirectory(engine, userIds)
  const named = people.map((person) => ({
    person,
    booker:
      "userId" in person
        ? toBooker(known, person.userId)
        : { userId: null, name: person.name ?? null, email: person.email, timeZone: null }
  }))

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
      if (hasStarted(loaded, engine.now)) {
        refuse({ code: "CLOSED", message: "This has already started." })
      }
      const { userIds: accounts, emails } = await readAlreadyIn(
        engine,
        loaded,
        named.map(({ booker }) => booker)
      )
      for (const userId of hostIds(loaded)) {
        accounts.add(userId)
        emails.add(directory.users.get(userId)?.email?.toLowerCase() ?? null)
      }
      const alreadyIn: Named[] = []
      const bookings: Booking[] = []
      for (const { person, booker } of named) {
        const { userId, email } = booker
        if ((userId !== null && accounts.has(userId)) || (email !== null && emails.has(email))) {
          alreadyIn.push(person)
          continue
        }
        accounts.add(userId)
        emails.add(email)
        const booking = addBooking(draft, { ...booker, isInvited: true })
        const invited = addPlace(draft, loaded, booking, { status: "invited", takesNumber: false })
        logEvent(draft, event, "invited", { bookingId: booking.id, details: comment === null ? null : { comment } })
        const one = { booking, events: [invited], invitationComment: comment }
        bookings.push(toBooking(one))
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
