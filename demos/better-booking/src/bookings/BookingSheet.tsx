import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton
} from "@buildkitgg/shadcn"
import { isEqual } from "@buildkitgg/typescript-utils"
import { Clock3Icon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../components/LoadError"
import { Person } from "../components/Person"
import { RecordFiles } from "../files/RecordFiles"
import { announce } from "../lib/announce"
import { formatLongDate, formatShortDate, formatTime, formatTimes } from "../lib/dates"
import { useBooking, type BookingEvent } from "../lib/scheduling"
import { useNow } from "../lib/useNow"
import { useRefusal } from "../lib/useRefusal"
import { firstName, joinNames } from "../lib/words"
import { ChangeRoomDialog } from "../locations/ChangeRoomDialog"
import { EventRoom } from "../locations/EventRoom"
import { roomAt } from "../locations/roomNames"
import { useLocations } from "../locations/useLocations"
import { useViewer } from "../session/useViewer"
import { timeZoneCity } from "../timeZones/TimeZoneField"
import { useHostTimeZone } from "../timeZones/useHostTimeZone"
import { BookingDates } from "./BookingDates"
import { confirmCancel, confirmDecline } from "./confirmations"
import { MoveDialog } from "./MoveDialog"

interface BookingSheetProps {
  /** The open booking, or `null` for none. */
  bookingId: string | null
  onClose: () => void
}

/** A booking beside the page: its dates, files, and what a host can do about it. */
export function BookingSheet({ bookingId, onClose }: BookingSheetProps) {
  // Keeps what it shows while it slides away.
  const [shownId, setShownId] = useState(bookingId)
  if (bookingId && bookingId !== shownId) {
    setShownId(bookingId)
  }
  return (
    <Sheet open={bookingId !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent className="booking-sheet">
        {shownId && <BookingContent key={shownId} bookingId={shownId} />}
      </SheetContent>
    </Sheet>
  )
}

function BookingContent({ bookingId }: { bookingId: string }) {
  const { people } = useViewer()
  const { roomOf } = useLocations()
  const timeZone = useHostTimeZone()
  const now = useNow()
  const open = useBooking({ bookingId })
  const { booking, events, viewer, state, writeError } = open
  useRefusal(writeError)
  const [moving, setMoving] = useState<BookingEvent | null>(null)
  const [changing, setChanging] = useState<BookingEvent | null>(null)
  const [first] = events
  if (!booking || !first) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Booking</SheetTitle>
          <SheetDescription>{state === "error" ? "It didn’t load." : "Loading the booking"}</SheetDescription>
        </SheetHeader>
        {state === "error" ? (
          <LoadError of={open} />
        ) : (
          <div className="stack gap-3">
            <Skeleton style={{ height: 40 }} />
            <Skeleton style={{ height: 160 }} />
          </div>
        )}
      </>
    )
  }

  const name = booking.name ?? "Someone"
  // The first date that can still move. A class's date is everyone's, so that moves on the class's own page.
  const next = events.find(({ canReschedule, eventTypeId }) => canReschedule && eventTypeId !== null)
  const asked = events.find(({ canReschedule, rescheduleRequest }) => canReschedule && rescheduleRequest)
  // A lesson has a room of its own. A class's is everyone's, so that changes on the class's own page.
  const lesson = events.length === 1 && first.eventTypeId !== null ? first : null
  const room = roomOf(first)
  const isSameRoom = events.every(({ resourceIds }) => isEqual(resourceIds, first.resourceIds))
  const where = room ? !lesson && isSameRoom && `In ${roomAt(room)}` : !lesson && first.location
  const guestZone = booking.timeZone && booking.timeZone !== timeZone ? booking.timeZone : null

  async function cancel(event?: BookingEvent) {
    const only = event ?? (events.length === 1 ? first : undefined)
    const what = only ? formatShortDate(only.startTime, timeZone) : "every date that’s left"
    if ((await confirmCancel(name, what)) && (await open.cancel({ eventId: event?.id }))) {
      announce("Cancelled")
    }
  }

  async function decline() {
    if ((await confirmDecline(name)) && (await open.decline())) {
      announce(`${name} is declined`)
    }
  }

  async function confirm() {
    if (await open.confirm()) {
      announce(`${name} is booked`)
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle render={<div />}>
          <Person name={name} about={booking.email} size={40} />
        </SheetTitle>
      </SheetHeader>
      <div className="stack gap-1">
        <h3>
          {first.title} with {joinNames(first.hosts.map((host) => firstName(host.name ?? "someone who left")))}
        </h3>
        <SheetDescription>
          {events.length > 1 ? `${events.length} dates` : formatLongDate(first.startTime, timeZone)},{" "}
          {formatTimes(first.startTime, first.endTime, timeZone)}
          {where && `. ${where}`}
        </SheetDescription>
        {guestZone && (
          <p className="muted">
            {formatTime(first.startTime, guestZone)} for {firstName(name)}, in {timeZoneCity(guestZone)}
          </p>
        )}
      </div>
      {lesson && (
        <EventRoom
          event={lesson}
          coming={1}
          who={name}
          canChange={viewer.canManage && lesson.status === "confirmed" && new Date(lesson.startTime) > now}
        />
      )}
      <BookingDates
        events={events}
        now={now}
        timeZone={timeZone}
        viewer={viewer}
        onMove={setMoving}
        onChangeRoom={setChanging}
        onCancel={(event) => void cancel(event)}
      />
      {asked?.rescheduleRequest?.proposedTime && (
        <div className="booking-waiting">
          <Clock3Icon aria-hidden="true" />
          <div className="stack">
            <h3>Waiting for {firstName(name)}</h3>
            <p className="muted">
              You asked to move {formatShortDate(asked.startTime, timeZone)} to{" "}
              {formatShortDate(asked.rescheduleRequest.proposedTime.startTime, timeZone)},{" "}
              {formatTime(asked.rescheduleRequest.proposedTime.startTime, timeZone)}. It stays put until{" "}
              {firstName(name)} says yes.
            </p>
          </div>
        </div>
      )}
      <RecordFiles
        subjectType={schedulingSubjectTypes.booking}
        subjectId={bookingId}
        canChange={viewer.canManage}
        addLabel="Add file"
        nameOf={(userId) => firstName(people.find(({ id }) => id === userId)?.name ?? name)}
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
      {viewer.canDecide && (
        <SheetFooter className="booking-actions">
          <Button variant="outline" aria-disabled={open.isPending()} onClick={() => void decline()}>
            Decline
          </Button>
          <Button aria-disabled={open.isPending()} onClick={() => void confirm()}>
            Confirm
          </Button>
        </SheetFooter>
      )}
      {!viewer.canDecide && viewer.canCancel && (
        <SheetFooter className="booking-actions">
          {viewer.canManage && next && (
            <Button variant="outline" onClick={() => setMoving(next)}>
              Ask to move
            </Button>
          )}
          <Button variant="destructive" aria-disabled={open.isPending()} onClick={() => void cancel()}>
            Cancel booking
          </Button>
        </SheetFooter>
      )}
      {changing && <ChangeRoomDialog event={changing} coming={1} who={name} onClose={() => setChanging(null)} />}
      {moving && (
        <MoveDialog
          event={moving}
          bookingId={bookingId}
          name={name}
          requestReschedule={open.requestReschedule}
          writeError={writeError}
          onClose={() => setMoving(null)}
        />
      )}
    </>
  )
}
