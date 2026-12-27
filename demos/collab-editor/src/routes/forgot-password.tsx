import { FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { ButtonLink } from "../components/ButtonLink"
import { TextField } from "../components/TextField"
import { authRequest } from "../session/authRequest"
import { EntryFrame } from "../session/EntryFrame"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Choose a new password | Better Pages" }] }),
  component: ForgotPassword
})

function ForgotPassword() {
  const [email, setEmail] = useState("")
  const [isSent, setSent] = useState(false)
  const { error, isBusy, onSubmit } = useSubmit()
  return (
    <EntryFrame
      title={isSent ? "Check your email" : "Forgot your password?"}
      about={
        isSent
          ? `If ${email} has an account, a link to choose a new password is on its way.`
          : "Enter your email, and we’ll send you a link to choose a new one."
      }
    >
      {isSent ? (
        <div className="entry-actions">
          <p className="quiet">Nothing there after a few minutes? Look in your spam folder.</p>
          <ButtonLink variant="outline" size="lg" to="/sign-in">
            Back to sign in
          </ButtonLink>
        </div>
      ) : (
        <form
          onSubmit={onSubmit(
            () => authRequest("request-password-reset", { email, redirectTo: "/reset-password" }),
            () => setSent(true)
          )}
        >
          <FieldGroup>
            <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={setEmail} />
            <SubmitButton isBusy={isBusy} error={error}>
              {isBusy ? "Sending…" : "Send link"}
            </SubmitButton>
            <p className="entry-switch">
              <Link to="/sign-in" className="text-link">
                Back to sign in
              </Link>
            </p>
          </FieldGroup>
        </form>
      )}
    </EntryFrame>
  )
}
