import { useStore } from "@tanstack/react-form"
import { HistoryIcon } from "lucide-react"
import type { AnswerItem } from "../answers/answerValues"
import { readAnswer } from "../answers/formValues"
import { joinWords } from "../answers/words"
import type { ShownFile } from "../server/files.server"
import { AgreementAnswer } from "./fields/AgreementAnswer"
import { ChoiceAnswer } from "./fields/ChoiceAnswer"
import { DateAnswer } from "./fields/DateAnswer"
import { DropdownAnswer } from "./fields/DropdownAnswer"
import { FileAnswer } from "./fields/FileAnswer"
import type { KnownFiles, QuestionProps } from "./fields/questionProps"
import { RatingAnswer } from "./fields/RatingAnswer"
import { SeveralAnswer } from "./fields/SeveralAnswer"
import { TypedAnswer } from "./fields/TypedAnswer"

interface QuestionBoxProps extends QuestionProps {
  files: KnownFiles
  onFile: (file: ShownFile) => void
  /** What was answered before, when someone changes their answer. */
  before?: readonly AnswerItem[] | undefined
  /** Whether it's the one the editor has open. */
  isMarked: boolean
}

/** A question on the sheet, with what it was while its answer is being changed. */
export function QuestionBox({ before, isMarked, ...asked }: QuestionBoxProps) {
  const { form, question } = asked
  return (
    <div className={`question-box ${isMarked ? "is-marked" : ""}`} data-question={question.id}>
      <QuestionByKind {...asked} />
      {before && before.length > 0 && <WhatItWas form={form} question={question} before={before} />}
    </div>
  )
}

function QuestionByKind({ files, onFile, ...asked }: Pick<QuestionBoxProps, "form" | "question" | "files" | "onFile">) {
  switch (asked.question.kind) {
    case "oneChoice": {
      return <ChoiceAnswer {...asked} />
    }
    case "severalChoices": {
      return <SeveralAnswer {...asked} />
    }
    case "dropdown": {
      return <DropdownAnswer {...asked} />
    }
    case "date": {
      return <DateAnswer {...asked} />
    }
    case "rating": {
      return <RatingAnswer {...asked} />
    }
    case "file": {
      return <FileAnswer {...asked} files={files} onFile={onFile} />
    }
    case "agreement": {
      return <AgreementAnswer {...asked} />
    }
    default: {
      return <TypedAnswer {...asked} />
    }
  }
}

interface WhatItWasProps extends QuestionProps {
  before: readonly AnswerItem[]
}

function WhatItWas({ form, question, before }: WhatItWasProps) {
  const now = useStore(form.store, ({ values }) => readAnswer(values, question).join("\n"))
  if (now === before.map(({ value }) => value).join("\n")) {
    return null
  }
  return (
    <p className="was">
      <HistoryIcon className="icon" />
      It was: {joinWords(before)}
    </p>
  )
}
