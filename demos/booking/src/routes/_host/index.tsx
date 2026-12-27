import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { addDays, format, isSameDay, parseISO } from "date-fns"
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, DoorOpenIcon, MapPinIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { BookingSheet } from "../../bookings/BookingSheet"
import { NewBookingDialog } from "../../bookings/NewBookingDialog"
import { CalendarRooms } from "../../calendar/CalendarRooms"
import { CalendarWeek } from "../../calendar/CalendarWeek"
import { Choice } from "../../components/Choice"
import { formatWeek, inZone, isoDate, momentAt, mondayOf } from "../../lib/dates"
import { useNow } from "../../lib/useNow"
import { useLocations } from "../../locations/useLocations"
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
  const { week, day, host, view, location, booking = null } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { people } = useViewer()
  const { locations } = useLocations()
  const timeZone = useHostTimeZone()
  const now = useNow()
  const [isAdding, setAdding] = useState(false)
  const withRooms = locations.filter(({ rooms }) => rooms.length > 0)
  const shown = view && withRooms.length ? view : "week"
  const today = isoDate(inZone(now, timeZone))
  const date = parseISO(day ?? today)
  const monday = mondayOf(parseISO(week ?? today))
  /** What the address has for another day or week. It has none for today's, so that stays today's tomorrow. */
  const goTo = (days: number) => {
    if (shown === "rooms") {
      const next = isoDate(addDays(date, days))
      return { day: next === today ? undefined : next }
    }
    const next = addDays(monday, 7 * days)
    return { week: isSameDay(next, mondayOf(parseISO(today))) ? undefined : isoDate(next) }
  }
  const unit = shown === "rooms" ? "day" : "week"
  const place = withRooms.find(({ id }) => id === location)
  const content =
    shown === "rooms" ? (
      <CalendarRooms locations={withRooms} shownId={place?.id ?? null} date={isoDate(date)} now={now} />
    ) : (
      <CalendarWeek monday={momentAt(monday, "00:00", timeZone)} now={now} timeZone={timeZone} hostId={host} />
    )

  return (
    <>
      <Tabs
        className="calendar"
        value={shown}
        onValueChange={(next: string) =>
          void navigate({
            search: (previous) =>
              next === "rooms"
                ? { ...previous, view: "rooms", day: week, week: undefined }
                : { ...previous, view: undefined, week: day, day: undefined },
            replace: true
          })
        }
      >
        <header className="calendar-header">
          <h1>Calendar</h1>
          <nav className="row" aria-label={shown === "rooms" ? "Days" : "Weeks"}>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link to="/" search={(previous) => ({ ...previous, week: undefined, day: undefined })} />}
            >
              Today
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Previous ${unit}`}
              nativeButton={false}
              render={<Link to="/" search={(previous) => ({ ...previous, ...goTo(-1) })} />}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Next ${unit}`}
              nativeButton={false}
              render={<Link to="/" search={(previous) => ({ ...previous, ...goTo(1) })} />}
            >
              <ChevronRightIcon />
            </Button>
          </nav>
          <strong className="calendar-title" aria-live="polite">
            {shown === "rooms" ? (
              <>
                <span className="on-wide">{format(date, "EEEE, MMMM d, yyyy")}</span>
                <span className="on-phone">{format(date, "EEE, MMMM d")}</span>
              </>
            ) : (
              formatWeek(monday)
            )}
          </strong>
          <div className="row push calendar-tools">
            {withRooms.length > 0 && (
              <TabsList aria-label="Show by">
                <TabsTrigger value="week">
                  <CalendarDaysIcon />
                  Week
                </TabsTrigger>
                <TabsTrigger value="rooms">
                  <DoorOpenIcon />
                  Rooms
                </TabsTrigger>
              </TabsList>
            )}
            {shown === "week" && (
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
            )}
            {shown === "rooms" && withRooms.length > 1 && (
              <Choice
                label="Location"
                className="calendar-place"
                icon={<MapPinIcon />}
                items={[
                  { value: "all", label: withRooms.length === 2 ? "Both locations" : "All locations" },
                  ...withRooms.map(({ id, name }) => ({ value: id, label: name }))
                ]}
                value={place?.id ?? "all"}
                onChange={(next) =>
                  void navigate({
                    search: (previous) => ({ ...previous, location: next === "all" ? undefined : next }),
                    replace: true
                  })
                }
              />
            )}
            <Button onClick={() => setAdding(true)}>
              <PlusIcon />
              New
            </Button>
          </div>
        </header>
        {withRooms.length ? <TabsContent value={shown}>{content}</TabsContent> : content}
      </Tabs>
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
