import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { CalendarRangeIcon, ChevronDownIcon, PlusIcon, UserIcon } from "lucide-react"
import type { ReactNode } from "react"
import { ClassActions } from "../../classes/ClassActions"
import { DataTable, type Column } from "../../components/DataTable"
import { HostNames } from "../../components/HostNames"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { EventTypeActions } from "../../eventTypes/EventTypeActions"
import { formatMinutes } from "../../eventTypes/limitChoices"
import { formatSpan, formatTime } from "../../lib/dates"
import { useEventTypes, useSeriesList, type EventType, type Series } from "../../lib/scheduling"
import { useEveryPage } from "../../lib/useEveryPage"
import { useRefusal } from "../../lib/useRefusal"
import { useLocations, type PlacedRoom } from "../../locations/useLocations"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/event-types/")({
  head: () => ({ meta: [{ title: "Event types | Better Booking" }] }),
  component: EventTypesPage
})

const columnsWith = (second: string, fourth: string, fifth: string): Column[] => [
  { title: "Name", width: 190 },
  { title: second, width: 106 },
  { title: "Host", width: 186 },
  { title: fourth, width: 196 },
  { title: fifth, width: 156 },
  { title: "Actions", width: 156, align: "end", isTitleHidden: true }
]

function bookingWords({ requiresConfirmation, recurrence }: EventType): string {
  if (requiresConfirmation) {
    return "Host confirms"
  }
  return recurrence ? "Once or weekly" : "Right away"
}

/** What comes after a class's number of seats where its column has no title. */
function seatWords({ capacity }: Series): string {
  if (capacity === null) {
    return "on seats"
  }
  return capacity === 1 ? "seat" : "seats"
}

/** Where a lesson is: its room and that room's building, or what the host wrote. */
function whereWords(room: PlacedRoom | undefined, location: string | null): ReactNode {
  return room ? (
    <span key="where">
      {room.name}
      <span className="muted">, {room.location.name}</span>
    </span>
  ) : (
    location
  )
}

interface EventTypesTableProps {
  list: ReturnType<typeof useEventTypes>
  label: string
  empty: string
}

function EventTypesTable({ list, label, empty }: EventTypesTableProps) {
  const { eventTypes, state } = list
  const { roomOf } = useLocations()
  if (state === "error") {
    return <LoadError of={list} />
  }
  return (
    <DataTable
      label={label}
      columns={columnsWith("Length", "Where", "Booking")}
      empty={state === "ready" ? empty : "Loading"}
      rows={eventTypes.map((eventType) => ({
        id: eventType.id,
        cells: [
          <Link key="name" to="/event-types/$id" params={{ id: eventType.id }} className="row-link item-name">
            {eventType.title}
          </Link>,
          formatMinutes(eventType.durationMinutes),
          <HostNames key="host" hosts={eventType.hosts} method={eventType.availabilityMethod} />,
          whereWords(roomOf(eventType), eventType.location),
          bookingWords(eventType),
          <EventTypeActions key="actions" eventType={eventType} list={list} />
        ]
      }))}
    />
  )
}

function EventTypesPage() {
  const orgId = useViewer().organization.id
  const eventTypes = useEveryPage(useEventTypes({ orgId, limit: 100 }))
  const archived = useEveryPage(useEventTypes({ orgId, limit: 100, isArchived: true }))
  // Appointments that repeat are series too, and those are on the Bookings page.
  const classes = useEveryPage(useSeriesList({ orgId, hasEventType: false, limit: 100 }))
  useRefusal(eventTypes.writeError)
  useRefusal(archived.writeError)
  useRefusal(classes.writeError)
  return (
    <>
      <PageHeader title="Event types" about="What people can book, and who hosts it">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button disabled={!eventTypes.canCreate} />}>
            <PlusIcon />
            New
            <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem render={<Link to="/event-types/new" />}>
              <UserIcon />
              One-on-one
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link to="/classes/new" />}>
              <CalendarRangeIcon />
              Class
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PageHeader>
      <Section title="One-on-one" about="People pick a time that suits them">
        <EventTypesTable
          list={eventTypes}
          label="One-on-one"
          empty="Nothing to book yet. Make an event type, such as a trial lesson."
        />
      </Section>
      <Section title="Classes" about="People sign up for dates you set">
        {classes.state === "error" ? (
          <LoadError of={classes} />
        ) : (
          <DataTable
            label="Classes"
            columns={columnsWith("Seats", "When", "Sign-up")}
            empty={classes.state === "ready" ? "No classes yet. Make one, and people sign up." : "Loading"}
            rows={classes.series.map((series) => ({
              id: series.id,
              cells: [
                <Link key="name" to="/classes/$id" params={{ id: series.id }} className="row-link item-name">
                  {series.title}
                </Link>,
                <span key="seats">
                  {series.capacity ?? "No limit"} <span className="card-only">{seatWords(series)}</span>
                </span>,
                <HostNames key="host" hosts={series.hosts} />,
                `${formatSpan(series.firstStartTime, series.lastStartTime, series.timeZone)}, ${formatTime(series.startTime, series.timeZone)}`,
                series.bookedAsWhole ? "Whole class" : "Any date",
                <ClassActions key="actions" series={series} list={classes} />
              ]
            }))}
          />
        )}
      </Section>
      {archived.eventTypes.length > 0 && (
        <Section title="Archived" about="Nobody can book these">
          <EventTypesTable list={archived} label="Archived" empty="Nothing is archived." />
        </Section>
      )}
    </>
  )
}

function Section({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className="stack gap-3">
      <div className="section-title">
        <h2>{title}</h2>
        <p className="muted">{about}</p>
      </div>
      {children}
    </section>
  )
}
