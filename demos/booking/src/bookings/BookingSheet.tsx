import { Button, Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@buildkitgg/shadcn"
import { Clock3Icon } from "lucide-react"
import { useState } from "react"
import { Person } from "../components/Person"
import { RecordFiles } from "../files/RecordFiles"
import { formatLongDate, formatMonthDay, formatShortDate, formatTime, formatTimes } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { atPlace, describeWeekdays, firstName, nounOf } from "../lib/words"
import { subjectTypes } from "../scheduling/feature"
import { cancelBooking, type BookingDetails } from "../scheduling/host.functions"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { BookingDates } from "./BookingDates"
import { cancelMessage } from "./cancelMessage"
import { MoveDialog } from "./MoveDialog"
import { useAnswer } from "./useAnswer"

interface BookingSheetProps {
  /** The open booking, or `null` for none. */
  booking: BookingDetails | null
  onClose: () => void
}

/** A booking beside the page: its dates, files, and what a host can do about it. */
export function BookingSheet({ booking, onClose }: BookingSheetProps) {
  // Keeps what it shows while it slides away.
  const [shown, setShown] = useState(booking)
  if (booking && booking !== shown) {
    setShown(booking)
  }
  return (
    <Sheet open={booking !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent className="booking-sheet">{shown && <BookingContent booking={shown} />}</SheetContent>
    </Sheet>
  )
}

function BookingContent({ booking }: { booking: BookingDetails }) {
  const { people } = useViewer()
  const { isBusy, run } = useAction()
  const answer = useAnswer({ bookingId: booking.id, name: booking.name })
  const [movingId, setMovingId] = useState<string | null>(null)
  const { id, name, email, title, hostIds, dates, now, canEdit, location } = booking
  const noun = nounOf(title)
  const nameOf = (userId: string) => {
    const person = people.find((entry) => entry.id === userId)
    return person && firstName(person.name)
  }
  const hosts = hostIds.map((hostId) => nameOf(hostId) ?? "someone who left").join(" and ")
  const [first] = dates
  const upcoming = dates.filter(({ end, status }) => end > now && (status === "confirmed" || status === "pending"))
  const isRequest = upcoming.some(({ status }) => status === "pending")
  const asked = dates.find(({ moveRequest, end }) => moveRequest && end > now)

  async function cancel(dateIds: string[]) {
    const starts = dates.filter((date) => dateIds.includes(date.id)).map(({ start }) => start)
    if (await modals.confirm(cancelMessage({ title, name, starts }))) {
      await run(() => cancelBooking({ data: { bookingId: id, dateIds } }), {
        done: starts.length === 1 ? `The ${noun} is cancelled` : `The ${noun}s are cancelled`
      })
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle render={<div />}>
          <Person name={name} about={email} size={40} />
        </SheetTitle>
      </SheetHeader>
      <div className="stack gap-1">
        <h3>
          {dates.length > 1 ? `${title}, ${dates.length} weekly ${noun}s with ${hosts}` : `${title} with ${hosts}`}
        </h3>
        {first && (
          <SheetDescription>
            {dates.length > 1 ? describeWeekdays([first.start]) : formatLongDate(first.start)},{" "}
            {formatTimes(first.start, first.end)}, London time
            {dates.length === 1 && `, ${atPlace(location)}`}
          </SheetDescription>
        )}
      </div>
      <BookingDates booking={booking} onMove={setMovingId} onCancel={(dateId) => void cancel([dateId])} />
      {asked?.moveRequest && (
        <div className="booking-waiting">
          <Clock3Icon aria-hidden="true" />
          <div className="stack">
            <h3>Waiting for {firstName(name)}</h3>
            <p className="muted">
              You asked to move {formatMonthDay(asked.start)} to {formatShortDate(asked.moveRequest.start)},{" "}
              {formatTime(asked.moveRequest.start)}. It stays put until {firstName(name)} says yes.
            </p>
          </div>
        </div>
      )}
      <RecordFiles
        subjectType={subjectTypes.booking}
        subjectId={id}
        canChange={canEdit}
        addLabel="Add file"
        nameOf={(userId) => nameOf(userId) ?? firstName(name)}
      >
        {({ add, list }) => (
          <section className="stack booking-files" aria-label="Files">
            <div className="row">
              <h3 className="grow">Files</h3>
              {add}
            </div>
            {list}
          </section>
        )}
      </RecordFiles>
      {canEdit && upcoming[0] && (
        <SheetFooter className="booking-actions">
          {isRequest ? (
            <>
              <Button variant="outline" aria-disabled={answer.isBusy} onClick={() => void answer.decline()}>
                Decline
              </Button>
              <Button aria-disabled={answer.isBusy} onClick={() => void answer.confirm()}>
                Confirm
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setMovingId(upcoming[0]!.id)}>
                Ask to move
              </Button>
              <Button
                variant="destructive"
                aria-disabled={isBusy}
                onClick={() => void cancel(upcoming.map((date) => date.id))}
              >
                Cancel {noun}
                {upcoming.length > 1 && "s"}
              </Button>
            </>
          )}
        </SheetFooter>
      )}
      {movingId && <MoveDialog booking={booking} dateId={movingId} onClose={() => setMovingId(null)} />}
    </>
  )
}
