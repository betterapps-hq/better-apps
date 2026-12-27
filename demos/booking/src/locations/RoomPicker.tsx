import { Button, RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { CircleCheckIcon, MapPinnedIcon } from "lucide-react"
import { useId, useState, type ReactNode } from "react"
import { count } from "../lib/words"
import { PlacePhoto } from "./PlacePhoto"
import { elsewhere } from "./roomChoice"
import type { PlacedRoom } from "./useLocations"

interface RoomPickerProps {
  /** What the choice is about, such as "Room". */
  label: string
  /** A room's id, `elsewhere`, or empty before there's a choice. */
  value: string
  onChange: (picked: string) => void
  rooms: readonly PlacedRoom[]
  /** The rooms that not everyone fits in, which show when someone asks for them. */
  tooSmall?: { rooms: readonly PlacedRoom[]; words: string }
  /** What to say about each room. */
  children: (room: PlacedRoom) => RoomWords
  /** The field that says where it is when that's not in a room. Without it, that can't be picked. */
  somewhereElse?: ReactNode
  isDisabled?: boolean
}

interface RoomWords {
  /** Whether it can be had, in a word or two. */
  status?: ReactNode
  about?: ReactNode
  /** Whether it's used next to the one that's picked. */
  isUsed?: boolean
}

/** The rooms with their photos, to pick one of. */
export function RoomPicker({
  label,
  value,
  onChange,
  rooms,
  tooSmall,
  children,
  somewhereElse,
  isDisabled = false
}: RoomPickerProps) {
  const name = useId()
  const [areSmallShown, setSmallShown] = useState(false)
  const small = tooSmall?.rooms.filter(({ id }) => id !== value) ?? []
  // One that was picked before the class got more seats stays in view.
  const picked = tooSmall?.rooms.filter(({ id }) => id === value) ?? []
  return (
    <div className="room-picker stack gap-4">
      <RadioGroup
        aria-label={label}
        className="room-options"
        // Without a name for all of them, a form would want each one picked.
        name={name}
        required
        disabled={isDisabled}
        value={value}
        onValueChange={(next) => onChange(String(next))}
      >
        {[...rooms, ...picked, ...(areSmallShown ? small : [])].map((room) => (
          <RoomOption key={room.id} room={room} {...children(room)} />
        ))}
        {somewhereElse && (
          <Option
            value={elsewhere}
            photo={
              <span className="place-photo room-option-mark">
                <MapPinnedIcon aria-hidden="true" />
              </span>
            }
            name="Somewhere else"
            about={<p className="muted">A video call, or a place that isn’t yours</p>}
          />
        )}
      </RadioGroup>
      {value === elsewhere && somewhereElse}
      {tooSmall && small.length > 0 && (
        <p className="muted">
          {small.length === 1 ? "1 room is" : `${count(small.length, "room")} are`} too small for {tooSmall.words}.{" "}
          <Button variant="link" className="link-inline" onClick={() => setSmallShown(!areSmallShown)}>
            {areSmallShown ? "Hide" : "Show"} {small.length === 1 ? "it" : "them"}
          </Button>
        </p>
      )}
    </div>
  )
}

function RoomOption({ room, ...words }: RoomWords & { room: PlacedRoom }) {
  const { id, name, people, photo, location } = room
  return (
    <Option
      value={id}
      photo={<PlacePhoto photo={photo} kind="room" />}
      name={name}
      place={`${location.name}, fits ${people}`}
      {...words}
    />
  )
}

interface OptionProps extends RoomWords {
  value: string
  photo: ReactNode
  name: string
  place?: string
}

function Option({ value, photo, name, place, status, about, isUsed = false }: OptionProps) {
  const id = useId()
  return (
    <div className="room-option" data-used={isUsed || undefined}>
      {photo}
      <div className="room-option-words">
        <div className="room-option-title">
          <label htmlFor={id} id={`${id}-name`}>
            {name}
          </label>
          {place && <span className="muted">{place}</span>}
          {status && <span className="push">{status}</span>}
        </div>
        {about}
      </div>
      {isUsed && <CircleCheckIcon aria-hidden="true" className="room-option-used" />}
      <RadioGroupItem id={id} value={value} aria-labelledby={`${id}-name`} />
    </div>
  )
}
