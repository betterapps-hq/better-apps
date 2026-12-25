import { formatMinutes } from "../eventTypes/limitChoices"
import { withForm } from "../forms/useAppForm"
import { valuesOf } from "./classForm"

/** How people sign up for a class. */
export const SignUpFields = withForm({
  defaultValues: valuesOf(null, ""),
  render: function SignUpFields({ form }) {
    return (
      <>
        <form.AppField name="capacity">
          {({ Text }) => <Text label="Seats" type="number" min={1} required />}
        </form.AppField>
        <form.AppField name="question">
          {({ Text }) => (
            <Text
              label="Ask people"
              placeholder="Do you have a guitar?"
              hint="Optional. They answer it when they sign up."
              maxLength={200}
            />
          )}
        </form.AppField>
        <form.AppField name="hasWaitlist">
          {({ OnOff, form: { state } }) => (
            <OnOff
              title="Waitlist"
              about={`When a seat opens, whoever has waited longest gets an email and ${formatMinutes(state.values.confirmWithin)} to take it.`}
            />
          )}
        </form.AppField>
      </>
    )
  }
})
