import { ComboboxField, SelectField } from "@buildkitgg/shadcn-tanstack-form"
import { answerChecks, given } from "../../answers/formValues"
import { readyOptions } from "./options"
import { askedWith, type QuestionProps } from "./questionProps"

/** The longest list that's quicker to look through than to search. */
const shortList = 8

/** A question with one answer to pick from a list that opens. A long list can be searched. */
export function DropdownAnswer({ form, question }: QuestionProps) {
  const items = readyOptions(question.options).map(({ id, label }) => ({ value: id, label }))
  const shared = {
    ...askedWith(question),
    form,
    name: `choice.${question.id}`,
    validators: answerChecks(question, given.choice)
  } as const
  if (items.length > shortList) {
    return <ComboboxField {...shared} items={items} placeholder="Search or pick one" emptyMessage="Nothing like that" />
  }
  return (
    <SelectField
      {...shared}
      items={question.isRequired ? items : [{ value: null, label: "None" }, ...items]}
      placeholder="Pick one"
    />
  )
}
