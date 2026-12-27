import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { addDays, isSameDay } from "date-fns"
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { BookingSheet } from "../../bookings/BookingSheet"
import { NewBookingDialog } from "../../bookings/NewBookingDialog"
import { CalendarWeek } from "../../calendar/CalendarWeek"
import { Choice } from "../../components/Choice"
import { LoadError } from "../../components/LoadError"
import { formatWeek, isoDate, mondayOf } from "../../lib/dates"
import { useEvents } from "../../lib/scheduling"
import { useEveryPage } from "../../lib/useEveryPage"
import { useNow } from "../../lib/useNow"
import { useViewer } from "../../session/useViewer"
import { useHostTimeZone } from "../../timeZones/useHostTimeZone"

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined)

const search = z.object({
  /** A date in the week to show, or this week without one. */
  week: isoDay,
  host: z.string().optional().catch(undefined),
  /** The day by room, in place of the week. */
  view: z.literal("rooms").optional().catch(undefined),
  /** The day that the rooms show, or today without one. */
  day: isoDay,
  /** The building whose rooms show, or every one without it. */
  location: z.string().optional().catch(undefined),
  /** The booking that's open. */
  booking: z.string().optional().catch(undefined)
})

export const Route = createFileRoute("/_host/")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Calendar | Better Booking" }] }),
  component: CalendarPage
})

function CalendarPage() {
  const { week, host, booking = null } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { people } = useViewer()
  const timeZone = useHostTimeZone()
  const now = useNow()
  const [isAdding, setAdding] = useState(false)
  // Noon is on the same day in every time zone near it.
  const monday = mondayOf(week ? `${week}T12:00:00Z` : now, timeZone)
  const shown = useEveryPage(
    useEvents({
      from: new Date(monday.getTime()).toISOString(),
      to: new Date(addDays(monday, 7).getTime()).toISOString(),
      hostId: host,
      limit: 100
    })
  )
  const { events, state } = shown
  const showWeek = (day: Date) => (isSameDay(mondayOf(now, timeZone), day) ? undefined : isoDate(day))

  return (
    <>
      <header className="calendar-header">
        <h1>Calendar</h1>
        <nav className="row" aria-label="Weeks">
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/" search={(previous) => ({ ...previous, week: undefined })} />}
          >
            Today
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous week"
            nativeButton={false}
            render={<Link to="/" search={(previous) => ({ ...previous, week: showWeek(addDays(monday, -7)) })} />}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next week"
            nativeButton={false}
            render={<Link to="/" search={(previous) => ({ ...previous, week: showWeek(addDays(monday, 7)) })} />}
          >
            <ChevronRightIcon />
          </Button>
        </nav>
        <strong aria-live="polite">{formatWeek(monday)}</strong>
        <div className="row push">
          <Choice
            label="Host"
            className="calendar-host"
            items={[
              { value: "all", label: "All hosts" },
              ...people.map(({ id, name }) => ({ value: id, label: name }))
            ]}
            value={host ?? "all"}
            onChange={(next) =>
              void navigate({
                search: (previous) => ({ ...previous, host: next === "all" ? undefined : next }),
                replace: true
              })
            }
          />
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            New
          </Button>
        </div>
      </header>
      {state === "error" ? (
        <LoadError of={shown} />
      ) : (
        <CalendarWeek monday={monday} now={now} timeZone={timeZone} events={events} />
      )}
      <BookingSheet
        bookingId={booking}
        onClose={() =>
          void navigate({ search: (previous) => ({ ...previous, booking: undefined }), resetScroll: false })
        }
      />
      <NewBookingDialog isOpen={isAdding} onClose={() => setAdding(false)} />
    </>
  )
}
