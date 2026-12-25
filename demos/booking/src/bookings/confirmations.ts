import { firstName } from "../lib/words"
import { modals } from "../ui"

/** Asks a host whether to cancel what someone booked, or one date of it. */
export const confirmCancel = (name: string | null, what: string) =>
  modals.confirm({
    title: `Cancel ${what}?`,
    description: `We’ll email ${firstName(name ?? "them")}. The time opens up for other people.`,
    confirmLabel: "Cancel booking",
    cancelLabel: "Keep it"
  })

/** Asks a host whether to say no to a request, since the guest gets an email straight away. */
export const confirmDecline = (name: string | null) =>
  modals.confirm({
    title: `Decline ${name ?? "this request"}?`,
    description: `We’ll email ${firstName(name ?? "them")}. The time opens up for other people.`,
    confirmLabel: "Decline",
    cancelLabel: "Not now"
  })
