import { joinNames, weekdayNames, weekdayOf, weekdays } from "./dates"

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** The initials of a name, for avatars. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : (words[0]?.slice(0, 2) ?? "?")).toUpperCase()
}

/** Such as "1 seat" or "3 seats". */
export const count = (amount: number, one: string, many = `${one}s`) => `${amount} ${amount === 1 ? one : many}`

/** What people call a place: "The Annex" for "The Annex, 4 Mill Lane", and "Hollis Street" for "18 Hollis Street". */
export const placeName = (location: string) => location.split(",")[0]!.replace(/^\d+\s+/, "")

/** Whether something happens on a call rather than at a place. */
export const isCall = (location: string) => /call$/i.test(location.trim())

/** Where something takes place, to end a sentence: "at 18 Hollis Street", or "on a video call". */
export function atPlace(location: string): string {
  return isCall(location) ? `on a ${location.trim().toLowerCase()}` : `at ${location}`
}

const nouns = ["lesson", "call", "meeting", "session", "appointment", "visit", "consultation", "chat", "class"]

/** What one booking of something is called, such as "lesson" for "Piano lesson". */
export function nounOf(title: string): string {
  const last = title.trim().toLowerCase().split(/\s+/).at(-1) ?? ""
  return nouns.includes(last) ? last : "booking"
}

/** The days dates fall on, such as "Tuesdays and Thursdays", or "Tue and Thu" when it's `short` and there are several. */
export function describeWeekdays(dates: readonly string[], short = false): string {
  const used = new Set(dates.map(weekdayOf))
  const days = weekdays.filter((day) => used.has(day)).map((day) => weekdayNames[day])
  return joinNames(days.map((day) => (short && days.length > 1 ? day.slice(0, 3) : `${day}s`)))
}

/** An address as people write it, such as `book.example.com/s/guitar`, without the parts that only your machine needs. */
export function shownAddress(address: string): string {
  const { host, pathname } = new URL(address)
  const custom = /^(.+\.[^.]+)\.booking\.localhost(?::\d+)?$/.exec(host)?.[1]
  return `${custom ?? host}${pathname === "/" ? "" : pathname}`
}
