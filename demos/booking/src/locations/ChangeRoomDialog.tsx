import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError
} from "@buildkitgg/shadcn"
import { addDays, startOfDay } from "date-fns"
import { MailIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../components/LoadError"
import { StatusBadge } from "../components/StatusBadge"
import { announce } from "../lib/announce"
import { formatLongDate, formatTimes, inZone } from "../lib/dates"
import { useEvents, type CalendarEvent } from "../lib/scheduling"
import { count } from "../lib/words"
import { timesAround } from "./aroundTime"
import { describeRoomChange } from "./describeRoom"
import { NotFree } from "./NotFree"
import { theRoom } from "./roomNames"
import { RoomPicker } from "./RoomPicker"
import { inTheWay, usesOf } from "./roomUse"
import { TimesBar } from "./TimesBar"
import { useLocations } from "./useLocations"
import { useRoomEvents } from "./useRoomEvents"

interface ChangeRoomDialogProps {
  event: Pick<CalendarEvent, "id" | "title" | "startTime" | "endTime" | "timeZone" | "resourceIds">
  /** How many people come to it. */
  coming: number
  /** Who they are, such as "Elena Rossi" or "the 9 people coming". */
  who: string
  onClose: () => void
}

/** Puts one date of a class, or a lesson, in another room. */
export function ChangeRoomDialog({ event, coming, who, onClose }: ChangeRoomDialogProps) {
  const { id, title, startTime, endTime, timeZone } = event
  const { rooms, roomOf } = useLocations()
  const { update, writeError, isPending } = useEvents(null)
  const current = roomOf(event)
  const [pickedId, setPickedId] = useState(current?.id ?? "")
  const midnight = startOfDay(inZone(startTime, timeZone))
  const inRooms = useRoomEvents(rooms, { from: midnight, to: addDays(midnight, 1) })
  const stretch = { start: new Date(startTime), end: new Date(endTime) }
  const others = inRooms.events.filter((other) => other.id !== id)
  const options = rooms.map((room) => {
    const uses = usesOf(room, others)
    return { room, reason: inTheWay(room, uses, stretch), times: timesAround(room, uses, stretch) }
  })
  const parts = options.flatMap(({ times: { open, taken, own } }) => [...(open ? [open] : []), ...taken, own])
  const day = { start: Math.min(...parts.map(({ start }) => start)), end: Math.max(...parts.map(({ end }) => end)) }
  const picked = options.find(({ room }) => room.id === pickedId && room !== current)

  async function change() {
    if (!picked) {
      return
    }
    const changed = await update(
      { id },
      { resourceIds: [picked.room.id], location: null, allowConflicts: picked.reason !== null }
    )
    if (changed) {
      announce(`${title} is in ${theRoom(picked.room)}`)
      onClose()
    } else {
      // Someone else may have just taken it. What's in it now says so.
      await inRooms.refresh()
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="room-dialog">
        <DialogHeader>
          <DialogTitle>{current ? "Change the room" : "Pick a room"}</DialogTitle>
          <DialogDescription>
            {title} on {formatLongDate(startTime, timeZone)}, {formatTimes(startTime, endTime, timeZone)}
          </DialogDescription>
        </DialogHeader>
        <LoadError of={inRooms} />
        <RoomPicker
          label="Room"
          value={pickedId}
          onChange={setPickedId}
          rooms={rooms.filter((room) => room.people >= coming || room === current)}
          tooSmall={{ rooms: rooms.filter((room) => room.people < coming && room !== current), words: who }}
        >
          {(room) => {
            const { reason, times } = options.find((option) => option.room === room)!
            const isFree = reason === null
            return {
              status:
                room === current ? (
                  <StatusBadge tone="neutral">It’s here now</StatusBadge>
                ) : (
                  inRooms.isReady && (
                    <StatusBadge tone={isFree ? "brand" : "warning"}>{isFree ? "Free" : "Not free"}</StatusBadge>
                  )
                ),
              about: inRooms.isReady && <TimesBar times={times} day={day} />
            }
          }}
        </RoomPicker>
        {picked?.reason && <NotFree room={picked.room} reason={picked.reason} />}
        {picked && coming > 0 && (
          <div className="plan-notice room-email">
            <MailIcon aria-hidden="true" />
            <div>
              <strong>We’ll email {who}</strong>
              <p className="muted">“{describeRoomChange({ title, startTime, timeZone, room: picked.room })}”</p>
            </div>
          </div>
        )}
        {writeError && <FieldError role="alert">{writeError.message}</FieldError>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {current ? `Keep ${theRoom(current)}` : "Close"}
          </Button>
          <Button disabled={!picked || !inRooms.isReady} aria-disabled={isPending()} onClick={() => void change()}>
            {picked
              ? `${current ? "Change to" : "Use"} ${theRoom(picked.room)}${picked.reason ? " anyway" : ""}`
              : "Change room"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The people coming, such as "the 9 people coming". */
export const whoIsComing = (coming: number) =>
  coming === 1 ? "the one person coming" : `the ${count(coming, "person", "people")} coming`
