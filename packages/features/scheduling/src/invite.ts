import { openEvent } from "./access.js"
import { readAlreadyIn } from "./alreadyIn.js"
import { byStaff, logEvent, makeChange, send } from "./change.js"
import { requireStaffOf } from "./changeEvent.js"
import type { Config } from "./config.js"
import { engineOf, type Context } from "./engine.js"
import { forbid, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { readDirectory } from "./load.js"
import { aboutBooking } from "./messages.js"
import { addBooking, toBooker } from "./newEvent.js"
import { hasStarted, refuse } from "./notice.js"
import { addPlace, hostIds } from "./places.js"
import type { Booking } from "./records.js"
import { requireMembers, runHook } from "./rules.js"
import { toBooking, toEvent } from "./views.js"

type Named = Parsed<"invite">["people"][number]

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
        event.id,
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
