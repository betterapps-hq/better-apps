import { RadioGroupItem } from "@buildkitgg/shadcn"
import { RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { HeartIcon, StarIcon } from "lucide-react"
import { answerChecks, given } from "../../answers/formValues"
import { markSteps } from "../../components/Marks"
import { askedWith, type QuestionProps } from "./questionProps"

/** A question that's answered with one to five stars or hearts. */
export function RatingAnswer({ form, question }: QuestionProps) {
  const Icon = question.shape === "hearts" ? HeartIcon : StarIcon
  return (
    <RadioGroupField
      {...askedWith(question)}
      form={form}
      name={`choice.${question.id}`}
      validators={answerChecks(question, given.choice)}
      className="rating"
    >
      {markSteps.map((step) => (
        <label key={step} htmlFor={`${question.id}-${step}`}>
          <RadioGroupItem
            id={`${question.id}-${step}`}
            value={String(step)}
            className="visually-hidden"
            aria-label={`${step} of 5`}
          />
          <Icon aria-hidden="true" />
        </label>
      ))}
    </RadioGroupField>
  )
}
