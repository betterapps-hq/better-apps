import type { PlaceDay, RoomDay } from "./roomDay"

interface RoomBarProps extends Pick<PlaceDay, "first" | "last" | "time"> {
  uses: RoomDay["uses"]
}

/** When a room is taken today, and how far the day is, unless it's closed. The words beside it say the same. */
export function RoomBar({ uses, first, last, time }: RoomBarProps) {
  const at = (hour: number) => `${(100 * (hour - first)) / (last - first)}%`
  return (
    <span className="room-bar" aria-hidden="true">
      {uses.map(({ event, start, end }) => (
        <span
          key={event.id}
          data-over={end <= time || undefined}
          style={{ insetInlineStart: at(start), width: `calc(${at(first + end - start)} - 1px)` }}
        />
      ))}
      {last > first && time >= first && time <= last && (
        <span className="room-bar-now" style={{ insetInlineStart: at(time) }} />
      )}
    </span>
  )
}
