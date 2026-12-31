import type { CannotBookReason } from "@better-apps/scheduling"

const words: Record<CannotBookReason, string> = {
  cancelled: "Cancelled",
  alreadyBooked: "You’ve signed up",
  bookedAsWhole: "Only with the whole class",
  notAllowed: "You can’t sign up for this",
  archived: "Not open for sign-up",
  paused: "Not open for sign-up",
  started: "Already started",
  ended: "Over",
  notOpenYet: "Sign-up isn’t open yet",
  closed: "Sign-up has closed",
  full: "Full"
}

/** Why someone can't sign up, such as "Sign-up has closed", or `null` when they can. */
export const whyNotBook = (reason: CannotBookReason | null): string | null => reason && words[reason]
