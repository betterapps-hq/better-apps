import { InputField, SwitchField } from "@buildkitgg/shadcn-tanstack-form"
import { formatMinutes } from "../eventTypes/limitChoices"
import { withForm } from "../forms/useAppForm"
import { valuesOf } from "./classForm"

/** How people sign up for a class. */
export const SignUpFields = withForm({
  defaultValues: valuesOf(null, ""),
  render: function SignUpFields({ form }) {
    return (
      <>
        <InputField
          form={form}
          name="question"
          label="Ask people"
          placeholder="Do you have a guitar?"
          hint="Optional. They answer it when they sign up."
          maxLength={200}
        />
        <SwitchField
          form={form}
          name="hasWaitlist"
          label="Waitlist"
          hint={`When a seat opens, whoever has waited longest gets an email and ${formatMinutes(form.state.values.confirmWithin)} to take it.`}
        />
      </>
    )
  }
})
