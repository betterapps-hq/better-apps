import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { CalendarRangeIcon, ChevronDownIcon, PlusIcon, UserIcon } from "lucide-react"
import type { ReactNode } from "react"
import { DataTable, type Column } from "../../components/DataTable"
import { HostNames } from "../../components/HostNames"
import { PageHeader } from "../../components/PageHeader"
import { ItemActions } from "../../eventTypes/ItemActions"
import { formatTime } from "../../lib/dates"
import { describeWeekdays, placeName } from "../../lib/words"
import { listEventTypes } from "../../scheduling/host.functions"
import type { EventType } from "../../scheduling/types"

export const Route = createFileRoute("/_host/event-types/")({
  loader: () => listEventTypes(),
  head: () => ({ meta: [{ title: "Event types | Better Booking" }] }),
  component: EventTypesPage
})

const columnsWith = (second: string, fourth: string, fifth: string): Column[] => [
  { title: "Name", width: 190 },
  { title: second, width: 86 },
  { title: "Host", width: 206 },
  { title: fourth, width: 196 },
  { title: fifth, width: 156 },
  { title: "Actions", align: "end", isTitleHidden: true }
]

function bookingWords({ requiresConfirmation, maxOccurrences }: EventType): string {
  if (requiresConfirmation) {
    return "Host confirms"
  }
  return maxOccurrences > 1 ? "Once or weekly" : "Right away"
}

function EventTypesPage() {
  const { eventTypes, classes, address } = Route.useLoaderData()
  return (
    <>
      <PageHeader title="Event types" about="What people can book, and who hosts it">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button />}>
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
        <DataTable
          label="One-on-one"
          columns={columnsWith("Length", "Where", "Booking")}
          empty="Nothing to book yet. Make an event type, such as a trial lesson."
          rows={eventTypes.map((eventType) => ({
            id: eventType.id,
            cells: [
              <Link key="name" to="/event-types/$id" params={{ id: eventType.id }} className="row-link item-name">
                {eventType.title}
              </Link>,
              `${eventType.durationMinutes} min`,
              <HostNames key="host" hostIds={eventType.hostIds} hosting={eventType.hosting} />,
              placeName(eventType.location),
              bookingWords(eventType),
              <ItemActions key="actions" item={eventType} address={`${address}/${eventType.slug}`} />
            ]
          }))}
        />
      </Section>
      <Section title="Classes" about="People sign up for dates you set">
        <DataTable
          label="Classes"
          columns={columnsWith("Seats", "When", "Sign-up")}
          empty="No classes yet. Make one with its dates, and people sign up."
          rows={classes.map((series) => ({
            id: series.id,
            cells: [
              <Link key="name" to="/classes/$id" params={{ id: series.id }} className="row-link item-name">
                {series.title}
              </Link>,
              String(series.capacity),
              <HostNames key="host" hostIds={[series.hostId]} hosting="one" />,
              series.dates[0]
                ? `${describeWeekdays(
                    series.dates.map(({ start }) => start),
                    true
                  )}, ${formatTime(series.dates[0].start)}`
                : "No dates",
              series.bookedAsWhole ? "Whole course" : "Any date",
              <ItemActions key="actions" item={series} address={`${address}/${series.slug}`} />
            ]
          }))}
        />
      </Section>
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
