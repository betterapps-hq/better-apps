import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
  RadioGroup
} from "@buildkitgg/shadcn"
import { useState } from "react"
import { DateChoice } from "../booking/DateChoice"
import { LoadError } from "../components/LoadError"
import { announce } from "../lib/announce"
import { formatLongDate, formatShortDate, formatTime, formatTimes } from "../lib/dates"
import { hostNames } from "../lib/hosts"
import { useEvents, type BookingEvent, type useBooking } from "../lib/scheduling"
import { describeSeatsLeft } from "../lib/seats"
import { useEveryPage } from "../lib/useEveryPage"
import { roomAt } from "../locations/roomNames"
import { useSitePlaces } from "../site/useSitePlaces"
import { TimePicker } from "../times/TimePicker"
import { useTimes } from "../times/useTimes"

interface MoveProps {
  event: BookingEvent
  open: ReturnType<typeof useBooking>
  /** The booking's key, where it's opened with the link in an email. */
  bookingKey: string | undefined
  timeZone: string
  onClose: () => void
}

/** Moves one of a guest's dates: an appointment to another free time, or a class to another of its dates. */
export function MoveMyDateDialog(props: MoveProps) {
  const { event, timeZone, onClose } = props
  const isClass = event.eventTypeId === null
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className={isClass ? undefined : "time-dialog"}>
        <DialogHeader>
          <DialogTitle>Move {formatLongDate(event.startTime, timeZone)}</DialogTitle>
          <DialogDescription>
            {isClass ? `The other dates of ${event.title}.` : `The times you can book ${hostNames(event.hosts)}.`}
          </DialogDescription>
        </DialogHeader>
        {isClass ? <MoveToDate {...props} /> : <MoveToTime {...props} />}
      </DialogContent>
    </Dialog>
  )
}

/** Moves the date, says so, and closes the dialog. */
function useMove({ event, open, timeZone, onClose }: MoveProps) {
  return async (startTime: string, toEventId?: string) => {
    const to = toEventId ? { toEventId, startTime } : { startTime }
    if (await open.reschedule({ eventId: event.id, ...to })) {
      announce(`Moved to ${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`)
      onClose()
    }
  }
}

interface MoveFooterProps {
  open: MoveProps["open"]
  /** What they pick. */
  what: "time" | "date"
  /** Where it goes, once that's picked. */
  startTime: string | null
  timeZone: string
  onMove: () => void
  onClose: () => void
}

function MoveFooter({ open, what, startTime, timeZone, onMove, onClose }: MoveFooterProps) {
  return (
    <>
      {open.writeError && <FieldError role="alert">{open.writeError.message}</FieldError>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button disabled={!startTime} aria-disabled={open.isPending()} onClick={onMove}>
          {startTime
            ? `Move to ${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`
            : `Pick a ${what} first`}
        </Button>
      </DialogFooter>
    </>
  )
}

function MoveToTime(props: MoveProps) {
  const { event, open, bookingKey, timeZone, onClose } = props
  const times = useTimes({
    eventType: event.eventTypeId ? { id: event.eventTypeId } : null,
    timeZone,
    near: event.startTime,
    bookingId: open.booking?.id,
    eventId: event.id,
    key: bookingKey
  })
  const move = useMove(props)
  const { startTime } = times
  return (
    <>
      <TimePicker times={times} />
      <MoveFooter
        open={open}
        what="time"
        startTime={startTime}
        timeZone={timeZone}
        onMove={() => startTime && void move(startTime)}
        onClose={onClose}
      />
    </>
  )
}

function MoveToDate(props: MoveProps) {
  const { event, open, timeZone, onClose } = props
  const dates = useEveryPage(
    useEvents({
      orgId: open.booking?.orgId ?? undefined,
      seriesId: event.seriesId ?? undefined,
      limit: 100
    })
  )
  const { events, state } = dates
  const { roomOf } = useSitePlaces()
  const [pickedId, setPickedId] = useState<string | null>(null)
  const move = useMove(props)
  const others = events.filter(({ id, viewer }) => id !== event.id && viewer.canBook)
  const picked = others.find(({ id }) => id === pickedId)
  if (state === "error") {
    return <LoadError of={dates} />
  }
  return (
    <>
      {others.length ? (
        <RadioGroup value={pickedId} onValueChange={(next) => setPickedId(String(next))} aria-label="Dates">
          <ul className="lined move-dates">
            {others.map((other) => {
              const { id, startTime, endTime } = other
              const room = roomOf(other)
              return (
                <DateChoice key={id} value={id} about={describeSeatsLeft(other)}>
                  <strong>{formatShortDate(startTime, timeZone)}</strong>
                  <span className="muted">{formatTimes(startTime, endTime, timeZone)}</span>
                  {room && !event.resourceIds.includes(room.id) && (
                    <span className="other-room">In {roomAt(room)}</span>
                  )}
                </DateChoice>
              )
            })}
          </ul>
        </RadioGroup>
      ) : (
        <output className="muted">
          {state === "ready" ? "No other date has a seat right now." : "Loading the other dates"}
        </output>
      )}
      <MoveFooter
        open={open}
        what="date"
        startTime={picked?.startTime ?? null}
        timeZone={timeZone}
        onMove={() => picked && void move(picked.startTime, picked.id)}
        onClose={onClose}
      />
    </>
  )
}
