import type { ClassDetails } from "../scheduling/host.functions"
import type { Weekday } from "../scheduling/types"

/** What the class form holds. */
export interface ClassDraft {
  title: string
  hostId: string
  location: string
  capacity: number
  bookedAsWhole: boolean
  question: string
  hasWaitlist: boolean
  days: Weekday[]
  startsAt: string
  endsAt: string
  from: string
  until: string
  skip: { from: string; to: string } | null
}

/** The parts of a class that stay the same on every date. */
export function detailsOf({ title, hostId, location, capacity, question, hasWaitlist }: ClassDraft) {
  return { title, hostId, location, capacity, question, hasWaitlist }
}

/** A saved class as the form holds it. Its dates change on its own page, so the form leaves them alone. */
export function draftOf(series: ClassDetails): ClassDraft {
  const { title, hostId, location, capacity, bookedAsWhole, question, hasWaitlist, dates } = series
  const start = dates[0]?.start ?? ""
  return {
    title,
    hostId,
    location,
    capacity,
    bookedAsWhole,
    question: question ?? "",
    hasWaitlist,
    days: [],
    startsAt: start.slice(11),
    endsAt: dates[0]?.end.slice(11) ?? "",
    from: start.slice(0, 10),
    until: start.slice(0, 10),
    skip: null
  }
}
