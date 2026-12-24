import { Button, Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { CalendarCheckIcon, CalendarClockIcon, ChevronUpIcon, HourglassIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { DataTable, type Column } from "../../components/DataTable"
import { StatusBadge } from "../../components/StatusBadge"
import { RecordFiles } from "../../files/RecordFiles"
import {
  dateOf,
  formatLongDate,
  formatMonthDay,
  formatShortDate,
  formatTime,
  formatTimes,
  joinNames
} from "../../lib/dates"
import { useAction } from "../../lib/useAction"
import { atPlace, count, describeWeekdays, nounOf } from "../../lib/words"
import { MoveMyDateDialog } from "../../myBookings/MoveMyDateDialog"
import { myStatus } from "../../myBookings/myStatus"
import { subjectTypes } from "../../scheduling/feature"
import {
  cancelMyDates,
  getMyBooking,
  keepBooking,
  keepMyDate,
  moveMyDate,
  type MyBooking
} from "../../scheduling/guest.functions"
import { startGuestSession } from "../../session/guestSession"
import { Notice } from "../../site/Notice"
import { pageTitle } from "../../site/pageTitle"
import { SiteTitle } from "../../site/SiteTitle"
import { modals } from "../../ui"

export const Route = createFileRoute("/book/$org/bookings/$id")({
  validateSearch: z.object({
    /** Whether they just booked it. */
    isNew: z.boolean().optional().catch(undefined)
  }),
  loader: ({ params: { org, id } }) => getMyBooking({ data: { org, id } }),
  head: ({ loaderData, matches }) => ({ meta: [pageTitle(loaderData?.title ?? "Your booking", matches)] }),
  component: MyBookingPage
})

/** One side of a move: its date, or its time when both are on the same day. */
const formatMove = (start: string, other: string) =>
  dateOf(start) === dateOf(other) ? formatTime(start) : formatMonthDay(start)

const capitalize = (word: string) => `${word[0]!.toUpperCase()}${word.slice(1)}`

/** Such as "Your piano lessons". A class keeps its name. */
function titleOf({ title, classId, dates }: MyBooking): string {
  const isPlural = dates.length > 1 && nounOf(title) !== "booking"
  return classId ? title : `Your ${title[0]!.toLowerCase()}${title.slice(1)}${isPlural ? "s" : ""}`
}

/** Such as "Weekly with Ada, 10:30 to 11:15 AM at 18 Hollis Street". */
function aboutOf({ classId, dates, location }: MyBooking, hosts: string): string {
  const [first] = dates
  if (!first) {
    return `With ${hosts} ${atPlace(location)}`
  }
  const times = formatTimes(first.start, first.end)
  if (classId) {
    return `${describeWeekdays(dates.map(({ start }) => start))}, ${times}, with ${hosts} ${atPlace(location)}`
  }
  return dates.length > 1
    ? `Weekly with ${hosts}, ${times} ${atPlace(location)}`
    : `With ${hosts}, ${formatLongDate(first.start)}, ${times} ${atPlace(location)}`
}

function MyBookingPage() {
  const booking = Route.useLoaderData()
  const { isNew } = Route.useSearch()
  const { id: bookingId, now, title, hosts, dates, classId, canMove, isMine } = booking
  const [movingId, setMovingId] = useState<string | null>(null)
  const [isShowingEarlier, setShowingEarlier] = useState(false)
  const { isBusy, run } = useAction()
  // The last date that's over stays, and the ones before it fold away.
  const earlier = isShowingEarlier ? 0 : Math.max(0, dates.filter(({ end }) => end <= now).length - 1)
  const noun = classId ? "class" : nounOf(title)
  const hostNames = joinNames(hosts.map(({ name }) => name))
  const [host = { id: "", name: "the host" }] = hosts
  const isPending = dates.some(({ status, end }) => status === "pending" && end > now)
  const columns: Column[] = [
    { title: noun === "booking" ? "Date" : capitalize(noun), width: 200 },
    { title: "Time", width: 156 },
    { title: "Status", width: 216 },
    { title: "Actions", align: "end", isTitleHidden: true }
  ]

  async function cancel({ id: dateId, start, status }: MyBooking["dates"][number]) {
    const isWaiting = status === "waitlisted"
    const confirmed = await modals.confirm({
      title: isWaiting ? `Leave the waitlist for ${formatLongDate(start)}?` : `Cancel ${formatLongDate(start)}?`,
      description: isWaiting
        ? "You lose your place in line."
        : `The time opens up for other people. ${dates.length > 1 ? "Your other dates stay as they are." : "You can book again any time."}`,
      confirmLabel: isWaiting ? "Leave waitlist" : `Cancel ${noun}`,
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => cancelMyDates({ data: { bookingId, dateIds: [dateId] } }), {
        done: `${formatShortDate(start)} is cancelled`
      })
    }
  }

  return (
    <div className="my-bookings">
      <SiteTitle title={titleOf(booking)} about={aboutOf(booking, hostNames)} />
      {isPending ? (
        <Notice
          icon={HourglassIcon}
          title={`Waiting for ${hostNames}`}
          about="We’ll email you when it’s confirmed. The time is yours until then."
        />
      ) : (
        isNew && (
          <Notice
            icon={CalendarCheckIcon}
            title={dates.every(({ status }) => status === "waitlisted") ? "You’re on the waitlist" : "You’re booked"}
            about="We’ve emailed you the details, with a link to this page."
          />
        )
      )}
      {dates
        .filter(({ moveRequest, end, status }) => moveRequest && end > now && status === "confirmed")
        .map(({ id: dateId, start, moveRequest }) => (
          <Notice
            key={dateId}
            icon={CalendarClockIcon}
            title={`${host.name} would like to move ${formatMonthDay(start)}`}
            about={`New time: ${formatLongDate(moveRequest!.start)}, ${formatTime(moveRequest!.start)}. ${
              moveRequest!.comment ? `“${moveRequest!.comment}” ` : ""
            }Your ${noun} stays where it is until you answer.`}
          >
            <Button
              size="sm"
              aria-disabled={isBusy}
              onClick={() =>
                void run(() => moveMyDate({ data: { bookingId, dateId, start: moveRequest!.start } }), {
                  done: `Moved to ${formatMove(moveRequest!.start, start)}`
                })
              }
            >
              Move to {formatMove(moveRequest!.start, start)}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMovingId(dateId)}>
              Pick another time
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-disabled={isBusy}
              onClick={() =>
                void run(() => keepMyDate({ data: { bookingId, dateId } }), {
                  done: `${formatMonthDay(start)} stays as it is`
                })
              }
            >
              Keep {formatMove(start, moveRequest!.start)}
            </Button>
          </Notice>
        ))}
      <div className="my-dates">
        {earlier > 0 && (
          <Button variant="ghost" size="sm" className="show-earlier" onClick={() => setShowingEarlier(true)}>
            <ChevronUpIcon />
            Show {count(earlier, `earlier ${noun}`)}
          </Button>
        )}
        <DataTable
          label={titleOf(booking)}
          columns={columns}
          rows={dates.slice(earlier).map((date) => {
            const { label, tone } = myStatus(date, host.name, now)
            const day = formatShortDate(date.start)
            const canChange = date.start > now && date.status !== "cancelled" && date.status !== "declined"
            return {
              id: date.id,
              cells: [
                <strong key="day">{day}</strong>,
                formatTime(date.start),
                <StatusBadge key="status" tone={tone}>
                  {label}
                </StatusBadge>,
                canChange && (
                  <div key="actions" className="row">
                    {canMove && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Move ${day}`}
                        onClick={() => setMovingId(date.id)}
                      >
                        Move
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={date.status === "waitlisted" ? `Leave the waitlist for ${day}` : `Cancel ${day}`}
                      aria-disabled={isBusy}
                      onClick={() => void cancel(date)}
                    >
                      {date.status === "waitlisted" ? "Leave" : "Cancel"}
                    </Button>
                  </div>
                )
              ]
            }
          })}
        />
      </div>
      <RecordFiles
        subjectType={classId ? subjectTypes.class : subjectTypes.booking}
        subjectId={classId ?? bookingId}
        canChange={!classId}
        addLabel="Add file"
        nameOf={(userId) => hosts.find(({ id }) => id === userId)?.name ?? (classId ? undefined : "you")}
        beforeAdd={async () => {
          if (!isMine) {
            await startGuestSession()
            await run(() => keepBooking({ data: { bookingId } }))
          }
        }}
      >
        {({ add, list }) => (
          <Card>
            <CardHeader>
              <h2>Files</h2>
              <CardDescription>
                {classId ? "Everyone in the class can open these" : `Only you and ${hostNames} can open these`}
              </CardDescription>
              {add && <CardAction>{add}</CardAction>}
            </CardHeader>
            <CardContent>{list}</CardContent>
          </Card>
        )}
      </RecordFiles>
      {movingId && <MoveMyDateDialog booking={booking} dateId={movingId} onClose={() => setMovingId(null)} />}
    </div>
  )
}
