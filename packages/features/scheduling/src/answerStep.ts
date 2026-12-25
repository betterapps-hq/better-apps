// What an answer, or booking again, does to what someone has. Events and classes booked as a whole both go by this, so
// a yes can't give someone a place in one of them that it doesn't give in the other.
import type { LettingIn } from "./notice.js"
import type { Answer } from "./records.js"
import type { AttendeeRow, BookingRow } from "./schema.js"

export type AnswerStep =
  /** They take the place that's held for them. */
  | "take"
  /** They give that place up, for whoever is next. */
  | "giveUp"
  /** They were invited and say yes, which gives them a place when there is one. */
  | "comeIn"
  /** They were invited and don't come after all. Their seat, or their turn on the waitlist, is free. */
  | "stayOut"
  /** Only what they said changes. */
  | "say"

type Has = Pick<AttendeeRow | BookingRow, "status">

/** What `answerInvitation` and `answerBookingEvent` do. */
export function stepOf({ isInvited }: Pick<BookingRow, "isInvited">, { status }: Has, answer: Answer): AnswerStep {
  const isYes = answer === "yes"
  switch (status) {
    case "offered":
      if (isYes) {
        return "take"
      }
      return isInvited ? "stayOut" : "giveUp"
    case "invited":
      return isYes ? "comeIn" : "say"
    // Someone who waits for a place, or for a host, said yes already. Another one doesn't get them in any sooner.
    case "waitlisted":
    case "pending":
    case "confirmed":
      return isYes || !isInvited ? "say" : "stayOut"
    case "declined":
    case "cancelled":
    case "replaced":
    case null:
      return "say"
  }
}

/** What booking again does for someone who's part of it already, or `null` when they keep what they have. */
export function stepAgain(
  { status }: Has,
  { allowConflicts }: Pick<LettingIn, "allowConflicts">
): "comeIn" | "take" | null {
  switch (status) {
    case "invited":
      return "comeIn"
    case "offered":
      return "take"
    case "waitlisted":
      // A host can let someone in who's waiting, past everyone who came before them.
      return allowConflicts ? "take" : null
    default:
      return null
  }
}
