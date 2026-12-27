import { inZone, isoDate } from "../lib/dates"

/** A part of a day, in hours after midnight. */
export interface DayPart {
  start: number
  end: number
}

const hourOf = (local: Date) => local.getHours() + local.getMinutes() / 60

/** What takes up some time: an event, or a time that a room can't be had. */
interface Timed {
  startTime: string
  endTime: string
}

/** An event with its place in its day's column. */
export interface Placed<Event extends Timed> extends DayPart {
  event: Event
  /** Which of the columns that events at the same time share. */
  lane: number
  lanes: number
}

/** The part of a day such as `2027-01-12` that an event is in, or `null` when it's on other days. */
function partOn({ startTime, endTime }: Timed, date: string, timeZone: string): DayPart | null {
  const [from, to] = [inZone(startTime, timeZone), inZone(endTime, timeZone)]
  const [first, last] = [isoDate(from), isoDate(to)]
  const start = first < date ? 0 : hourOf(from)
  const hours = (Date.parse(endTime) - Date.parse(startTime)) / 3_600_000
  // One that starts that day goes on for as long as it lasts, also on a night when the clocks change.
  const untilThen = last > date ? 24 : hourOf(to)
  const end = first === date ? Math.min(24, start + hours) : untilThen
  return first <= date && last >= date && end > start ? { start, end } : null
}

/** Places what's on during a day such as `2027-01-12`, side by side where it overlaps. The events are the soonest first. */
export function placeEvents<Event extends Timed>(
  events: readonly Event[],
  date: string,
  timeZone: string
): Placed<Event>[] {
  const placed: Placed<Event>[] = []
  let group: Placed<Event>[] = []
  const closeGroup = () => {
    const lanes = Math.max(0, ...group.map(({ lane }) => lane)) + 1
    for (const item of group) {
      item.lanes = lanes
    }
    group = []
  }
  for (const event of events) {
    const part = partOn(event, date, timeZone)
    if (!part) {
      continue
    }
    const { start } = part
    if (group.every(({ end }) => end <= start)) {
      closeGroup()
    }
    const taken = new Set(group.filter(({ end }) => end > start).map(({ lane }) => lane))
    let lane = 0
    while (taken.has(lane)) {
      lane += 1
    }
    const item = { event, ...part, lane, lanes: 1 }
    group.push(item)
    placed.push(item)
  }
  closeGroup()
  return placed
}
