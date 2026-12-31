import { FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { Link } from "@tanstack/react-router"
import { checkEmail, checkGiven, checkPassword, shortestPassword } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { useBotCheck } from "./useBotCheck"

interface AccountFieldsProps {
  /** An address that's given, such as the one an invitation is for. */
  email?: string
  /** What its button says, and what it says while it works. */
  action: string
  busy: string
  /** What someone accepts their terms by, such as "By joining". */
  by: string
  /** Runs once the account is there. */
  onMade: () => Promise<unknown>
}

/** Makes an account. */
export function AccountFields({ email, action, busy, by, onMade }: AccountFieldsProps) {
  const { writeError, run } = useAction()
  const botCheck = useBotCheck()
  const form = useAppForm({
    defaultValues: { name: "", email: email ?? "", password: "" },
    onSubmit: async ({ value }) => {
      await run(async () => {
        if (!botCheck.isPerson) {
          throw new Error("Wait for the check that you’re a person, and try again.")
        }
        await authClient.signUp.email(value, { headers: botCheck.headers })
        await onMade()
      })
    }
  })

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          {email && (
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              hint="Your invitation is for this address."
              disabled
            />
          )}
          <InputField
            form={form}
            name="name"
            label="Your name"
            autoComplete="name"
            maxLength={80}
            validators={{ onSubmit: checkGiven("Enter your name.") }}
          />
          {!email && (
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
              validators={{ onSubmit: checkGiven("Enter your email.", checkEmail) }}
            />
          )}
          <form.AppField name="password" validators={{ onSubmit: checkGiven("Enter a password.", checkPassword) }}>
            {(field) => (
              <field.PasswordField
                label="Password"
                autoComplete="new-password"
                hint={`At least ${shortestPassword} characters.`}
              />
            )}
          </form.AppField>
          {botCheck.isOn && <div ref={botCheck.place} className="bot-check" />}
          <form.Refusal error={writeError} />
          <form.Submit busy={busy} className="button-wide button-big">
            {action}
          </form.Submit>
          <p className="muted small">
            {by}, you accept our{" "}
            <Link to="/terms" className="text-link is-quiet">
              terms
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="text-link is-quiet">
              privacy page
            </Link>
            .
          </p>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  )
}
