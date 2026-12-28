import { useHydrated, useRouter } from "@tanstack/react-router"
import { useState } from "react"
import type { PublicForm } from "../server/publicForm.server"
import { AnswerSheet } from "./AnswerSheet"
import { ClosedPage } from "./ClosedPage"
import { readKept, type KeptAnswer } from "./keptAnswer"
import { SentPage, type SentAnswer } from "./SentPage"

interface AnswerPageProps {
  form: PublicForm
  /** The code of the short link someone came by. */
  via: string | null
}

/** A form for anyone to answer, and what comes after. */
export function AnswerPage({ form, via }: AnswerPageProps) {
  const router = useRouter()
  const isInBrowser = useHydrated()
  const [kept, setKept] = useState<KeptAnswer | null | undefined>()
  const [sent, setSent] = useState<SentAnswer | null>(null)
  const [isClosed, setClosed] = useState(false)

  if (isInBrowser && kept === undefined) {
    // Only the browser knows about an answer that was started before.
    setKept(readKept(form.id))
  }

  if (sent) {
    return (
      <SentPage
        form={form}
        sent={sent}
        onAgain={() => {
          setKept(null)
          setSent(null)
        }}
      />
    )
  }
  return isClosed || !form.isOpen ? (
    <ClosedPage form={form} />
  ) : (
    <AnswerSheet
      key={kept?.responseId}
      form={form}
      via={via}
      kept={kept ?? null}
      onSent={setSent}
      onClosed={async () => {
        // It closed while someone filled it in. The team's words about that came later than the page.
        await router.invalidate({ sync: true })
        setClosed(true)
      }}
    />
  )
}
