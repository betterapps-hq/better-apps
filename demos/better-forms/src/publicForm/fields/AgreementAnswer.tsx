import { CheckboxField } from "@buildkitgg/shadcn-tanstack-form"
import { answerChecks, given } from "../../answers/formValues"
import { askedWith, type QuestionProps } from "./questionProps"

/** Something to agree to by ticking it. */
export function AgreementAnswer({ form, question }: QuestionProps) {
  return (
    <CheckboxField
      {...askedWith(question)}
      form={form}
      name={`agreed.${question.id}`}
      validators={answerChecks(question, given.agreed)}
    />
  )
}
