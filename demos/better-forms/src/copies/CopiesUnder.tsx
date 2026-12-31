import { WebhookIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { joinNames } from "../lib/words"
import type { AnswerCopy } from "../server/copies.server"
import type { ResponseDetails } from "../server/responses.server"
import { getCopiesOf } from "./copies.functions"
import { useTroubles } from "./useTroubles"

const namesOf = (copies: readonly AnswerCopy[]) => joinNames(copies.map(({ name }) => name))

/** Such as "Café job board got it". What's missing goes first, since that's what someone can do something about. */
function describeCopies(copies: readonly AnswerCopy[]): string {
  const missing = copies.filter(({ state }) => state === "missing")
  if (missing.length > 0) {
    return `${namesOf(missing)} ${missing.length === 1 ? "doesn’t" : "don’t"} have it yet`
  }
  const sending = copies.filter(({ state }) => state === "sending")
  return sending.length > 0 ? `On its way to ${namesOf(sending)}` : `${namesOf(copies)} got it`
}

interface CopiesUnderProps {
  formId: string
  answer: Pick<ResponseDetails, "id" | "changedAt">
}

/** The pink copy under an answer, which says which apps have it. */
export function CopiesUnder({ formId, answer: { id, changedAt } }: CopiesUnderProps) {
  const [found, setFound] = useState<{ id: string; copies: AnswerCopy[] } | null>(null)
  // It's new each time the page's data is, which is when one may have arrived.
  const troubles = useTroubles()

  useEffect(() => {
    let isWanted = true
    getCopiesOf({ data: { formId, responseId: id } })
      .then((copies) => isWanted && setFound({ id, copies }))
      // Without them, the page shows everything else.
      .catch(() => undefined)
    return () => {
      isWanted = false
    }
  }, [formId, id, changedAt, troubles])

  if (found?.id !== id || found.copies.length === 0) {
    return null
  }
  return (
    <p className="slip-under is-pink">
      <WebhookIcon className="icon" />
      {describeCopies(found.copies)}
    </p>
  )
}
