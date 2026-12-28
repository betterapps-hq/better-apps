import { Button } from "@buildkitgg/shadcn"
import { useStore } from "@tanstack/react-form"
import { LoaderCircleIcon, SmartphoneIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { Question } from "../questions/question"
import { ThisDevice } from "./SheetBar"
import type { AnswerSheetState } from "./useAnswerSheet"

interface SendAreaProps {
  sheet: AnswerSheetState
  questions: readonly Question[]
  /** What the button says, such as "Send". */
  label: string
  /** What it says while it's on its way. */
  busy: string
  /** Whether the answer comes back after closing the page. */
  isKept?: boolean
  /** What else can be done with it. */
  children?: ReactNode
}

/** Sends the sheet, and says what happens until it's through. */
export function SendArea({ sheet, questions, label, busy, isKept = false, children }: SendAreaProps) {
  const { form, hold, isWaiting } = sheet
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting)
  const isPhoto = questions.every(({ kind, accepts }) => kind !== "file" || accepts === "photos")

  function whatItDoes(): string {
    if (isWaiting) {
      return `It sends when the ${isPhoto ? "photo" : "file"} is in`
    }
    if (isSubmitting) {
      return busy
    }
    return hold ? "Try again" : label
  }

  return (
    <>
      <Button
        type="submit"
        className={isWaiting ? "is-waiting" : ""}
        aria-disabled={isSubmitting || isWaiting}
        onClick={(event) => {
          if (isSubmitting || isWaiting) {
            event.preventDefault()
          }
        }}
      >
        {isWaiting && <LoaderCircleIcon className="animate-spin" />}
        {whatItDoes()}
      </Button>
      {children}
      {(isWaiting || hold || isKept) && (
        <output className={`form-kept ${isWaiting || hold ? "" : "only-narrow"}`}>
          <SmartphoneIcon className="icon" />
          <span>
            <SendNote hold={hold} isWaiting={isWaiting} />
          </span>
        </output>
      )}
    </>
  )
}

/** What someone should know before they put their phone away. */
function SendNote({ hold, isWaiting }: Pick<AnswerSheetState, "hold" | "isWaiting">) {
  if (isWaiting) {
    return "Keep this page open until it says thank you"
  }
  if (hold === "offline") {
    return "Keep this page open, and we’ll send it when you’re back online."
  }
  if (hold === "busy") {
    return (
      <>
        Keep this page open, and we’ll send it in a few minutes. It’s kept <ThisDevice />.
      </>
    )
  }
  return "Kept on this phone until you send it"
}
