import { modals } from "../ui"

/** Asks a guest whether to give up a place in line. */
export const confirmLeave = (what: string) =>
  modals.confirm({
    title: `Leave the waitlist for ${what}?`,
    description: "You lose your place in line.",
    confirmLabel: "Leave waitlist",
    cancelLabel: "Keep it"
  })

/** Asks a guest whether to cancel one of their dates, or all of them. */
export const confirmCancel = (what: string, description: string) =>
  modals.confirm({
    title: `Cancel ${what}?`,
    description,
    confirmLabel: "Cancel booking",
    cancelLabel: "Keep it"
  })
