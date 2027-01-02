import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { count } from "../lib/words"
import { shortLinksRepository } from "../repositories"
import { modals } from "../ui"
import type { FormLink } from "./useFormLinks"

/** What a link's answers come to when it's turned off. */
function staysWords(answers: number): string {
  if (answers === 0) {
    return "You can turn it on again."
  }
  return `Its ${count(answers, "answer")} ${answers === 1 ? "stays" : "stay"}, and you can turn it on again.`
}

/** Turns a short link off, once someone says they mean it, and on again. */
export function useTurnLink() {
  const { mutateAsync: update } = shortLinksRepository.useUpdateLink()
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function turnOff({ id, address, notes: { name } }: FormLink, answers: number) {
    const isMeant = await modals.confirm({
      title: `Turn off the ${name} link?`,
      description: (
        <span className="stack gap-3">
          <span>Anyone who scans its poster or opens {address} will see that the link is turned off.</span>
          <span className="muted">{staysWords(answers)}</span>
        </span>
      ),
      confirmLabel: "Turn it off",
      cancelLabel: "Keep it on"
    })
    if (isMeant) {
      await run(() => update({ linkId: id, enabled: false }), `“${name}” is off`)
    }
  }

  const turnOn = ({ id, notes: { name } }: FormLink) =>
    run(() => update({ linkId: id, enabled: true }), `“${name}” is on again`)

  return { turnOff, turnOn }
}
