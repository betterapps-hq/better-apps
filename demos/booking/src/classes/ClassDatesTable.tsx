import { Button, Progress } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { DataTable, type Column } from "../components/DataTable"
import { formatDay } from "../lib/dates"
import type { ClassDetails } from "../scheduling/host.functions"
import { DateStatus } from "./DateStatus"
import { ownTime } from "./ownTime"

const columns: Column[] = [
  { title: "Date", width: 190 },
  { title: "Seats", width: 210 },
  { title: "Status", align: "end", isTitleHidden: true }
]

/** Dates to a page. */
const pageLength = 11

interface ClassDatesTableProps {
  series: ClassDetails
  /** The date that's open beside the table. */
  openDateId: string | undefined
}

/** A class's dates, with how full each one is. */
export function ClassDatesTable({ series, openDateId }: ClassDatesTableProps) {
  const { id, title, capacity, dates, now, canEdit } = series
  const open = dates.findIndex((date) => date.id === openDateId)
  const [first, setFirst] = useState(() => Math.floor(Math.max(0, open) / pageLength) * pageLength)
  const shown = dates.slice(first, first + pageLength)
  return (
    <div className="stack gap-3">
      <DataTable
        label={`Dates of ${title}`}
        columns={columns}
        rowHeight={48}
        empty="This class has no dates."
        rows={shown.map((date) => {
          const taken = date.people.length
          const day = `${formatDay(date.start, now)}${ownTime(series, date.start)}`
          return {
            id: date.id,
            isSelected: date.id === openDateId,
            cells: [
              <Link
                key="date"
                to="/classes/$id"
                params={{ id }}
                search={{ date: date.id }}
                replace
                resetScroll={false}
                className="row-link item-name"
              >
                {day}
              </Link>,
              <span key="seats" className="row">
                <Progress
                  className="seats-bar"
                  value={Math.min(taken, capacity)}
                  max={capacity}
                  aria-label="Seats taken"
                />
                <span className="muted">
                  {taken} of {capacity}
                </span>
              </span>,
              <DateStatus key="status" classId={id} date={date} capacity={capacity} now={now} canEdit={canEdit} />
            ]
          }
        })}
      />
      {dates.length > pageLength && (
        <div className="row">
          <p className="muted grow" aria-live="polite">
            {shown.length} of {dates.length} dates
          </p>
          <Button variant="outline" size="sm" disabled={first === 0} onClick={() => setFirst(first - pageLength)}>
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={first + pageLength >= dates.length}
            onClick={() => setFirst(first + pageLength)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  )
}
