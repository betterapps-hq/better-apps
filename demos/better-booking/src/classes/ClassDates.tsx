import { Button, Progress, Tabs, TabsContent, TabsList, TabsTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { DataTable, type Column } from "../components/DataTable"
import { LoadError } from "../components/LoadError"
import { formatDateOf } from "../lib/dates"
import type { Series, useEvents } from "../lib/scheduling"
import { DateRoom } from "../locations/DateRoom"
import { useLocations } from "../locations/useLocations"
import { DateStatus } from "./DateStatus"

const columns: Column[] = [
  { title: "Date", width: 190 },
  { title: "Coming", width: 210 },
  { title: "Status", width: 146, align: "end", isTitleHidden: true }
]

const columnsWithRooms: Column[] = [
  { title: "Date", width: 130 },
  { title: "Room", width: 220 },
  { title: "Coming", width: 190 },
  { title: "Status", width: 110, align: "end", isTitleHidden: true }
]

type Dates = ReturnType<typeof useEvents>

interface ClassDatesProps {
  series: Series
  ahead: Dates
  past: Dates
  now: Date
  /** The date that's open beside the table, or under it where there's no room. */
  openId: string | null
  /** Whether to say which room each date is in. */
  hasRooms: boolean
}

/** A class's dates, with how full each one is. */
export function ClassDates({ series, ahead, past, now, openId, hasRooms }: ClassDatesProps) {
  const isOver = ahead.state === "ready" && !ahead.events.length
  const [picked, setPicked] = useState<string | null>(null)
  const list = (dates: Dates, empty: string) => (
    <DatesTable series={series} dates={dates} now={now} openId={openId} hasRooms={hasRooms} empty={empty} />
  )
  return (
    <Tabs value={picked ?? (isOver ? "past" : "ahead")} onValueChange={(next: string) => setPicked(next)}>
      <TabsList aria-label="Dates">
        <TabsTrigger value="ahead">Coming up</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
      </TabsList>
      <TabsContent value="ahead">{list(ahead, "No dates left.")}</TabsContent>
      <TabsContent value="past">{list(past, "No dates yet.")}</TabsContent>
    </Tabs>
  )
}

interface DatesTableProps extends Omit<ClassDatesProps, "ahead" | "past"> {
  dates: Dates
  empty: string
}

function DatesTable({ series, dates, now, openId, hasRooms, empty }: DatesTableProps) {
  const { roomOf } = useLocations()
  if (dates.state === "error") {
    return <LoadError of={dates} />
  }
  return (
    <div className="stack gap-3">
      <DataTable
        label={`Dates of ${series.title}`}
        columns={hasRooms ? columnsWithRooms : columns}
        rowHeight={hasRooms ? 57 : 48}
        empty={dates.state === "ready" ? empty : "Loading dates"}
        rows={dates.events.map((event) => ({
          id: event.id,
          isSelected: event.id === openId,
          cells: [
            <Link
              key="date"
              to="/classes/$id"
              params={{ id: series.id }}
              search={{ date: event.id }}
              replace
              resetScroll={false}
              hash="date"
              hashScrollIntoView={{ block: "nearest" }}
              className="row-link item-name"
            >
              {formatDateOf(event.startTime, series.startTime, now, series.timeZone)}
            </Link>,
            ...(hasRooms ? [<DateRoom key="room" room={roomOf(event)} location={event.location} />] : []),
            event.status !== "cancelled" && (
              <span key="seats" className="row">
                {event.capacity !== null && (
                  <Progress
                    className="seats-bar"
                    value={Math.min(event.coming, event.capacity)}
                    max={event.capacity}
                    aria-label="People coming"
                  />
                )}
                <span className="muted">
                  {event.capacity === null ? event.coming : `${event.coming} of ${event.capacity}`}
                </span>
              </span>
            ),
            <DateStatus key="status" event={event} now={now} />
          ]
        }))}
      />
      {dates.hasMore && (
        <div>
          <Button variant="outline" size="sm" onClick={() => void dates.loadMore()}>
            Show more
          </Button>
        </div>
      )}
    </div>
  )
}
