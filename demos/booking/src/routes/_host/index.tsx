import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { BookingSheet } from "../../bookings/BookingSheet"
import { NewBookingDialog } from "../../bookings/NewBookingDialog"
import { CalendarWeek } from "../../calendar/CalendarWeek"
import { Choice } from "../../components/Choice"
import { addDays, formatWeek, mondayOf } from "../../lib/dates"
import { getBooking, getCalendar } from "../../scheduling/host.functions"
import { useViewer } from "../../session/useViewer"

const search = z.object({
  /** A date in the week to show, or this week without one. */
  week: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  host: z.string().optional().catch(undefined),
  /** The booking that's open. */
  booking: z.string().optional().catch(undefined)
})

export const Route = createFileRoute("/_host/")({
  validateSearch: search,
  loaderDeps: ({ search: { week, booking } }) => ({ week, booking }),
  loader: async ({ deps: { week, booking } }) => {
    const [calendar, open] = await Promise.all([
      getCalendar({ data: { week } }),
      booking === undefined ? null : getBooking({ data: { id: booking } })
    ])
    return { calendar, open }
  },
  head: () => ({ meta: [{ title: "Calendar | Better Booking" }] }),
  component: CalendarPage
})

function CalendarPage() {
  const { calendar, open } = Route.useLoaderData()
  const { host = "" } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { people } = useViewer()
  const [isAdding, setAdding] = useState(false)
  const { monday, now, entries } = calendar
  const showWeek = (date: string) => (mondayOf(now) === date ? undefined : date)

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
            value={host || "all"}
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
      <CalendarWeek
        monday={monday}
        now={now}
        entries={host ? entries.filter(({ hostIds }) => hostIds.includes(host)) : entries}
      />
      <BookingSheet
        booking={open}
        onClose={() =>
          void navigate({ search: (previous) => ({ ...previous, booking: undefined }), resetScroll: false })
        }
      />
      <NewBookingDialog isOpen={isAdding} onClose={() => setAdding(false)} />
    </>
  )
}
