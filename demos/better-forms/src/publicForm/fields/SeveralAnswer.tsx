import { ControlledCheckbox, FormField } from "@buildkitgg/shadcn-form-controls"
import type { FocusEvent } from "react"
import { answerChecks, given } from "../../answers/formValues"
import { OptionLabel } from "./OptionLabel"
import { isInPairs, readyOptions } from "./options"
import { askedWith, type QuestionProps } from "./questionProps"

/** A question with several answers to pick. */
export function SeveralAnswer({ form, question }: QuestionProps) {
  const options = readyOptions(question.options)
  const { label, hint, required, fieldProps } = askedWith(question)
  return (
    <form.Field name={`choices.${question.id}`} validators={answerChecks(question, given.choices)}>
      {(field) => {
        const picked = field.state.value ?? []
        const [error] = field.state.meta.isTouched ? field.state.meta.errors : []
        return (
          <FormField
            {...fieldProps}
            // A group can't be marked as required, so its name says it.
            label={
              <>
                {label}
                {required && <span className="visually-hidden">, has to be answered</span>}
              </>
            }
            required={required}
            hint={hint}
            error={error}
          >
            {(control) => (
              <fieldset
                id={control.id}
                aria-labelledby={control["aria-labelledby"]}
                aria-describedby={control["aria-describedby"]}
                className={`options ${isInPairs(options) ? "is-two" : ""}`}
              >
                {options.map((option) => (
                  <OptionLabel key={option.id} option={option}>
                    <ControlledCheckbox
                      value={picked.includes(option.id)}
                      aria-invalid={control["aria-invalid"]}
                      onBlur={({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) => {
                        // Going from one option to the next is still answering the same question.
                        if (!currentTarget.closest("fieldset")?.contains(relatedTarget)) {
                          field.handleBlur()
                        }
                      }}
                      onChange={(isPicked) =>
                        field.handleChange(
                          // In the order of the list, so picking the same ones again is the same answer.
                          options
                            .map(({ id }) => id)
                            .filter((id) => (id === option.id ? isPicked : picked.includes(id)))
                        )
                      }
                    />
                  </OptionLabel>
                ))}
              </fieldset>
            )}
          </FormField>
        )
      }}
    </form.Field>
  )
}
