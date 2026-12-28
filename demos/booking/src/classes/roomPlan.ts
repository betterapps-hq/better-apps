// Which room each date of a class gets, while a host is still picking.
import { maxBy, sum, uniq } from "@buildkitgg/typescript-utils"
import type { BusyTime } from "../lib/scheduling"
import { busyIn, inTheWay, type InTheWay, type Stretch } from "../locations/roomUse"
import type { PlacedRoom } from "../locations/useLocations"

/** What a host picked. */
export interface RoomChoice {
  /** A room's id, `elsewhere`, or empty before there's a choice. */
  picked: string
  /** The rooms for the dates on which that one isn't free. Each date gets the first that's free then. */
  others: readonly string[]
  /** The dates that stay in it although it isn't free, by their starts. */
  kept: readonly string[]
}

export const chooseRoom = (picked: string): RoomChoice => ({ picked, others: [], kept: [] })

/** A room to pick, and why it can't be had on each date, or `null` where it's free. */
export interface RoomOption {
  room: PlacedRoom
  dates: (InTheWay | null)[]
}

/** One of a class's dates. */
export interface ClassDate extends Stretch {
  /** The day it was planned on where the class is, such as `2027-01-12`, which scheduling knows it by. */
  day: string
}

/** A date with the room it gets. */
export interface PlannedDate {
  date: ClassDate
  room: PlacedRoom | null
  /** Why it can't be in the room that was picked. */
  inTheWay: InTheWay | null
  /** Whether the host still has to say what happens on it. */
  isOpen: boolean
  /** Whether it stays in the room that was picked although that isn't free. */
  isKept: boolean
}

export interface RoomPlan {
  /** Every room, also the ones that are too small. */
  options: RoomOption[]
  picked: PlacedRoom | null
  dates: PlannedDate[]
  /** The dates on which the room that was picked isn't free, and the host still has to say what happens. */
  open: ClassDate[]
  /** The room that's free on the most of those, and on how many. */
  offer: { room: PlacedRoom; dates: number } | null
}

interface PlanInput {
  dates: readonly ClassDate[]
  choice: RoomChoice
  rooms: readonly PlacedRoom[]
  /** How many people have to fit. */
  seats: number
  /** When the rooms are taken or closed around these dates, by anything but this class. */
  busyTimes: readonly BusyTime[]
}

/** Puts a class in the room that was picked, and says where that room isn't free. */
export function planRooms({ dates, choice, rooms, seats, busyTimes }: PlanInput): RoomPlan {
  const options = rooms.map((room) => {
    const busy = busyIn(room, busyTimes)
    return { room, dates: dates.map((date) => inTheWay(room, busy, date)) }
  })
  const own = options.find(({ room }) => room.id === choice.picked)
  const fitting = options.filter((option) => option !== own && option.room.people >= seats)
  const others = choice.others.flatMap((id) => fitting.find(({ room }) => room.id === id) ?? [])
  const planned = dates.map((date, index) => {
    const reason = own?.dates[index] ?? null
    const other = reason ? others.find((option) => !option.dates[index]) : undefined
    const isClashing = Boolean(reason) && !other
    // It goes by when a date is. Once that changes, what the host said about it no longer counts.
    const isKept = isClashing && choice.kept.includes(date.start.toISOString())
    return {
      date,
      room: other?.room ?? own?.room ?? null,
      inTheWay: reason,
      isOpen: isClashing && !isKept,
      isKept
    }
  })
  const freeOn = (option: RoomOption) => sum(planned.map(({ isOpen }, index) => Number(isOpen && !option.dates[index])))
  // One in the same building first.
  const near = fitting.toSorted((one, other) => distance(one, own) - distance(other, own))
  const best = maxBy(near, freeOn)
  return {
    options,
    picked: own?.room ?? null,
    dates: planned,
    open: planned.filter(({ isOpen }) => isOpen).map(({ date }) => date),
    offer: best && freeOn(best) ? { room: best.room, dates: freeOn(best) } : null
  }
}

const distance = ({ room }: RoomOption, own: RoomOption | undefined) =>
  Number(room.location.id !== own?.room.location.id)

/** Whether some dates are in another room than the one that was picked. */
export const isShared = ({ dates, picked }: RoomPlan) => dates.some(({ room }) => room !== picked)

/**
 * The room that most of the dates are in, or the one that was picked when it has as many. It's the class's own, and only
 * the other dates have theirs from someone's choice for that date.
 */
const usualRoom = ({ dates, picked }: Pick<RoomPlan, "dates" | "picked">) =>
  maxBy(uniq([picked, ...dates.map(({ room }) => room)]), (each) => dates.filter(({ room }) => room === each).length) ??
  null

/** What scheduling saves of a plan: the class's own room, and for the dates in another one, theirs. */
export function roomSettings(plan: Pick<RoomPlan, "dates" | "picked">) {
  const usual = usualRoom(plan)
  return {
    roomId: usual?.id,
    resourcesByDate: plan.dates.flatMap(({ date, room }) =>
      room && room !== usual ? [{ date: date.day, resourceIds: [room.id] }] : []
    ),
    // It counts for every date, so it's only for when the host said that one can stay where it isn't free. Without that,
    // a room that someone just took keeps all of it from being saved.
    allowConflicts: plan.dates.some(({ isKept }) => isKept)
  }
}
