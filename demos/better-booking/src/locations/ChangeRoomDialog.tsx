import { Button, DialogFooter } from "@buildkitgg/shadcn"
import { MailIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../components/LoadError"
import { Panel } from "../components/Panel"
import { StatusBadge } from "../components/StatusBadge"
import { Refusal } from "../forms/formParts"
import { announce } from "../lib/announce"
import { formatLongDate, formatTimes, inZone, midnightOf } from "../lib/dates"
import { useEvents, type CalendarEvent } from "../lib/scheduling"
import { count } from "../lib/words"
import { timesAround } from "./aroundTime"
import { describePlaceChange } from "./describeRoom"
import { NotFree } from "./NotFree"
import { theRoom } from "./roomNames"
import { RoomPicker } from "./RoomPicker"
import { busyIn, inTheWay, takenIn } from "./roomUse"
import { TimesBar } from "./TimesBar"
import { useLocations } from "./useLocations"
import { useBusyRooms } from "./useRoomsOn"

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
  const inRooms = useBusyRooms(rooms, {
    from: midnightOf(inZone(startTime, timeZone), timeZone),
    to: midnightOf(inZone(endTime, timeZone), timeZone, 1)
  })
  const stretch = { start: new Date(startTime), end: new Date(endTime) }
  const others = inRooms.busyTimes.filter(({ eventId }) => eventId !== id)
  const options = rooms.map((room) => ({
    room,
    reason: inTheWay(room, busyIn(room, others), stretch),
    times: timesAround(room, takenIn(room, others), stretch)
  }))
  const isReady = inRooms.state === "ready"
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
    }
  }

  return (
    <Panel
      title={current ? "Change the room" : "Pick a room"}
      about={`${title} on ${formatLongDate(startTime, timeZone)}, ${formatTimes(startTime, endTime, timeZone)}`}
      size="wide"
      onClose={onClose}
    >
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
                isReady && <StatusBadge tone={isFree ? "brand" : "warning"}>{isFree ? "Free" : "Not free"}</StatusBadge>
              ),
            about: isReady && <TimesBar times={times} day={day} />
          }
        }}
      </RoomPicker>
      {picked?.reason && <NotFree room={picked.room} reason={picked.reason} />}
      {picked && coming > 0 && (
        <div className="plan-notice room-email">
          <MailIcon aria-hidden="true" />
          <div>
            <strong>We’ll email {who}</strong>
            <p className="muted">“{describePlaceChange({ title, dates: [startTime], timeZone, room: picked.room })}”</p>
          </div>
        </div>
      )}
      <Refusal error={writeError} />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {current ? `Keep ${theRoom(current)}` : "Close"}
        </Button>
        <Button disabled={!picked || !isReady} aria-disabled={isPending()} onClick={() => void change()}>
          {picked
            ? `${current ? "Change to" : "Use"} ${theRoom(picked.room)}${picked.reason ? " anyway" : ""}`
            : "Change room"}
        </Button>
      </DialogFooter>
    </Panel>
  )
}

/** The people coming, such as "the 9 people coming". */
export const whoIsComing = (coming: number) =>
  coming === 1 ? "the one person coming" : `the ${count(coming, "person", "people")} coming`
