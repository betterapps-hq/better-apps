import { InputField, TextareaField } from "@buildkitgg/shadcn-tanstack-form"
import { answerChecks, given } from "../../answers/formValues"
import { longest } from "../../answers/whyNotAnswer"
import { asksName, type Question } from "../../questions/question"
import { askedWith, type QuestionProps } from "./questionProps"

/** What helps a browser fill it in, and which keyboard a phone shows. */
function typing(question: Question) {
  switch (question.kind) {
    case "email": {
      return { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none" } as const
    }
    case "number": {
      return { inputMode: "decimal", autoComplete: "off" } as const
    }
    default: {
      return { maxLength: longest.shortText, autoComplete: asksName(question) ? "name" : "off" }
    }
  }
}

/** A question that's answered by typing. */
export function TypedAnswer({ form, question }: QuestionProps) {
  const shared = {
    ...askedWith(question),
    form,
    name: `text.${question.id}`,
    placeholder: question.example,
    validators: answerChecks(question, given.text)
  } as const
  return question.kind === "longText" ? (
    <TextareaField {...shared} rows={3} maxLength={longest.longText} />
  ) : (
    <InputField {...shared} {...typing(question)} />
  )
}
