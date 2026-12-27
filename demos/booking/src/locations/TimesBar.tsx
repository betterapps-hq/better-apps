import type { DayPart } from "../calendar/weekLayout"
import { formatShortClock, timeAt } from "../times/clock"
import type { RoomTimes } from "./aroundTime"

interface TimesBarProps {
  times: RoomTimes
  /** What the bars of all the rooms reach over, so the same time is in the same place on each. */
  day: DayPart
}

const formatHour = (hour: number) => formatShortClock(timeAt(Math.round(hour * 60)))

/** Such as "5 to 6 PM", or "11 AM to 12 PM". */
function formatPart({ start, end }: DayPart): string {
  const [from, to] = [formatHour(start), formatHour(end)]
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} to ${to}`
}

/** When a room is taken on a day, with the time that it's about. The words beside it say whether it's free then. */
export function TimesBar({ times: { open, taken, own }, day }: TimesBarProps) {
  const at = (hour: number) => (100 * (hour - day.start)) / (day.end - day.start)
  const place = ({ start, end }: DayPart) => ({ insetInlineStart: `${at(start)}%`, width: `${at(end) - at(start)}%` })
  const middle = (at(own.start) + at(own.end)) / 2
  // The hours of the building give way where the time's own words need the room.
  const hasRoom = (hour: number) => Math.abs(at(hour) - middle) > 20
  return (
    <div className="times-bar" aria-hidden="true">
      <div className="times-bar-line">
        {open && <span data-part="open" style={place(open)} />}
        {taken.map((part) => (
          <span key={part.start} data-part="taken" style={place(part)} />
        ))}
        <span data-part="own" style={place(own)} />
      </div>
      <div className="times-bar-words">
        {open && hasRoom(open.start) && (
          <span style={{ insetInlineStart: `${at(open.start)}%` }}>{formatHour(open.start)}</span>
        )}
        <span data-part="own" style={{ insetInlineStart: `${Math.min(90, Math.max(10, middle))}%` }}>
          {formatPart(own)}
        </span>
        {open && hasRoom(open.end) && (
          <span style={{ insetInlineEnd: `${100 - at(open.end)}%` }}>{formatHour(open.end)}</span>
        )}
      </div>
    </div>
  )
}
