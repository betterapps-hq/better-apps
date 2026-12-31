import { RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { useState } from "react"
import { guessKind } from "../questions/guessKind"
import { kindDetails } from "../questions/kindDetails"
import { newQuestion, questionKinds, type Question, type QuestionKind } from "../questions/question"
import { QuestionPicture } from "../questions/QuestionPicture"
import { useQuestions } from "./useQuestions"

interface KindGridProps {
  question: Question
  /** How many show before someone asks for the rest. */
  most?: number
}

/** What a guess sounds like in a sentence. */
const guesses: Record<QuestionKind, string> = {
  shortText: "People answer this with a few words.",
  longText: "This looks like a longer answer.",
  email: "This looks like an email address.",
  number: "This looks like a number.",
  date: "This looks like a date.",
  oneChoice: "This looks like one choice.",
  severalChoices: "This looks like several choices.",
  dropdown: "This looks like a dropdown.",
  rating: "This looks like a rating.",
  file: "This looks like a photo or a file.",
  agreement: "This looks like something to agree to."
}

/** Every kind a new question can be, the one its words sound like first. */
export function KindGrid({ question: { id, kind, title }, most = questionKinds.length }: KindGridProps) {
  const { setKind } = useQuestions()
  const [isWhole, setWhole] = useState(false)
  const guess = guessKind(title)
  const kinds = [guess, ...questionKinds.filter((each) => each !== guess)]
  const shown = isWhole ? kinds : kinds.filter((each, at) => at < most || each === kind)
  return (
    <div className="stack gap-3">
      <p id={`${id}-guess`} className="muted small" aria-live="polite">
        {guesses[guess]} Pick another kind if it isn’t.
      </p>
      <RadioGroup
        className="kinds"
        aria-labelledby={`${id}-guess`}
        value={kind}
        onValueChange={(picked) => setKind(id, picked as QuestionKind)}
      >
        {shown.map((each) => (
          <label key={each} htmlFor={`${id}-${each}`} className="kind">
            <RadioGroupItem id={`${id}-${each}`} value={each} className="visually-hidden" />
            <QuestionPicture question={newQuestion({ kind: each })} className="icon" />
            <span>{kindDetails(each).label}</span>
            <CheckIcon className="icon kind-check" />
          </label>
        ))}
        {shown.length < kinds.length && (
          <button type="button" className="kinds-more" onClick={() => setWhole(true)}>
            All kinds
            <ChevronDownIcon className="icon" />
          </button>
        )}
      </RadioGroup>
    </div>
  )
}
