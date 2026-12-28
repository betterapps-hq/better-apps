import { ArrowDownIcon, CircleAlertIcon, HourglassIcon, WifiOffIcon } from "lucide-react"
import type { ReactNode } from "react"
import { count } from "../lib/words"
import { goToFirstProblem } from "./useAnswerForm"
import type { AnswerSheetState } from "./useAnswerSheet"

interface SheetBarProps {
  sheet: AnswerSheetState
  /** What it says otherwise. */
  children?: ReactNode
}

/** Why an answer isn't sent yet, over the sheet. */
export function SheetBar({ sheet: { problems, hold }, children }: SheetBarProps) {
  if (problems > 0) {
    return (
      <button type="button" className="form-bar is-bad" onClick={goToFirstProblem}>
        <CircleAlertIcon className="icon" />
        {problems === 1 ? "One thing to fix before it’s sent" : `${count(problems, "thing")} to fix before it’s sent`}
        <ArrowDownIcon className="icon" />
      </button>
    )
  }
  if (hold) {
    return (
      <output className="form-bar is-yellow-soft">
        {hold === "busy" ? <HourglassIcon className="icon" /> : <WifiOffIcon className="icon" />}
        {hold === "busy" ? (
          "Not sent yet. Many answers are coming from this network, so we’re letting them in a few at a time."
        ) : (
          <span>
            Not sent yet. There’s no connection, but your answer is kept <ThisDevice />.
          </span>
        )}
      </output>
    )
  }
  return children
}

/** Where the answer is kept, as someone would say it. */
export function ThisDevice() {
  return (
    <>
      <span className="only-narrow">on this phone</span>
      <span className="only-wide">in this browser</span>
    </>
  )
}
