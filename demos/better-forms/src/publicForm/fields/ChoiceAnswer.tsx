import { RadioGroupItem } from "@buildkitgg/shadcn"
import { RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { answerChecks, given } from "../../answers/formValues"
import { OptionLabel } from "./OptionLabel"
import { isInPairs, readyOptions } from "./options"
import { askedWith, type QuestionProps } from "./questionProps"

/** A question with one answer to pick. */
export function ChoiceAnswer({ form, question }: QuestionProps) {
  const options = readyOptions(question.options)
  return (
    <RadioGroupField
      {...askedWith(question)}
      form={form}
      name={`choice.${question.id}`}
      validators={answerChecks(question, given.choice)}
      className={`options ${isInPairs(options) ? "is-two" : ""}`}
    >
      {options.map((option) => (
        <OptionLabel key={option.id} option={option}>
          <RadioGroupItem value={option.id} className="round" />
        </OptionLabel>
      ))}
    </RadioGroupField>
  )
}
