import { formatLongDate, formatTime } from "../lib/dates"
import { roomAt } from "./roomNames"

interface RoomChange {
  title: string
  startTime: string | Date
  /** Whoever reads it, reads the time as it is there. */
  timeZone: string
  room: { name: string; location: { name: string; address: string } }
}

/** What people coming are told when a date gets another room. */
export function describeRoomChange({ title, startTime, timeZone, room }: RoomChange): string {
  const { address } = room.location
  const where = `${roomAt(room)}${address ? `, ${address}` : ""}`
  return `On ${formatLongDate(startTime, timeZone)}, ${title} is in ${where}. Same time, ${formatTime(startTime, timeZone)}.`
}
