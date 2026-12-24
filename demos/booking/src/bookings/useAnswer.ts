import { useAction } from "../lib/useAction"
import { firstName } from "../lib/words"
import { answerBooking } from "../scheduling/host.functions"
import { modals } from "../ui"

/** Answers a guest's request for a time. Declining asks first, since the guest gets an email straight away. */
export function useAnswer({ bookingId, name }: { bookingId: string; name: string }) {
  const { isBusy, run } = useAction()

  async function decline() {
    const confirmed = await modals.confirm({
      title: `Decline ${name}?`,
      description: `We’ll email ${firstName(name)}. The time opens up for other people.`,
      confirmLabel: "Decline",
      cancelLabel: "Not now"
    })
    if (confirmed) {
      await run(() => answerBooking({ data: { bookingId, accept: false } }), { done: `${name} is declined` })
    }
  }

  const confirm = () => run(() => answerBooking({ data: { bookingId, accept: true } }), { done: `${name} is booked` })

  return { isBusy, confirm, decline }
}
