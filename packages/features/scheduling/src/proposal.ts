import { refuseInput } from "./errors.js"
import { longestEvent } from "./limits.js"
import { minute } from "./localTime.js"
import type { Range } from "./ranges.js"
import type { Answer } from "./records.js"
import type { AttendeeRow, EventRow } from "./schema.js"

/** The time someone proposes in place of an event's, as long as the event unless they say. */
export function readProposal(
  answer: Answer,
  time: { startTime: Date; endTime?: Date | undefined } | undefined,
  { now, event }: { now: Date; event: Pick<EventRow, "startTime" | "endTime" | "status"> }
): Range | null {
  if (!time) {
    return null
  }
  const start = time.startTime.getTime()
  const end = time.endTime?.getTime() ?? start + event.endTime.getTime() - event.startTime.getTime()
  if (answer === "yes") {
    refuseInput("A `yes` keeps the time, so there's nothing to propose.", ["proposedTime"])
  }
  if (start <= now.getTime()) {
    refuseInput("Propose a time that's still ahead.", ["proposedTime", "startTime"])
  }
  if (end <= start || end - start > longestEvent * minute) {
    refuseInput("The time has to end after it starts, and 14 days later at most.", ["proposedTime", "endTime"])
  }
  if (event.status === "scheduled" && start === event.startTime.getTime() && end === event.endTime.getTime()) {
    refuseInput("That's the time it has already. Propose another one.", ["proposedTime"])
  }
  return { start, end }
}

type Proposed = Pick<AttendeeRow, "proposedStartTime" | "proposedEndTime">

/** A proposed time as someone's row keeps it. */
export const toProposed = (time: Range | null): Proposed => ({
  proposedStartTime: time && new Date(time.start),
  proposedEndTime: time && new Date(time.end)
})

/** Whether someone proposed this time already, or none. */
export const isSameProposal = (row: Proposed | null, time: Range | null): boolean =>
  row?.proposedStartTime?.getTime() === time?.start && row?.proposedEndTime?.getTime() === time?.end

/** A proposed time in a message. */
export const proposedIn = (time: Range | null) =>
  time && { startTime: new Date(time.start), endTime: new Date(time.end) }
