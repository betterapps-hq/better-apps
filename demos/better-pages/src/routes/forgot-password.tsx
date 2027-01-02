import { useForm } from "@tanstack/react-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { ButtonLink } from "../components/ButtonLink"
import { hosted } from "../hosting"
import { authRequest } from "../session/authRequest"
import { EmailField } from "../session/EmailField"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { SubmitButton } from "../session/SubmitButton"

export const Route = createFileRoute("/forgot-password")({
  beforeLoad: () => {
    if (hosted) {
      throw redirect({ to: "/sign-in", search: { redirect: undefined } })
    }
  },
  head: () => ({ meta: [{ title: "Choose a new password | Better Pages" }] }),
  component: ForgotPassword
})

function ForgotPassword() {
  /** Where the link went. */
  const [sentTo, setSentTo] = useState<string | null>(null)
  const isSent = sentTo !== null
  const form = useForm({
    defaultValues: { email: "" },
    validators: {
      onSubmitAsync: ({ value: { email } }) =>
        failureOf(() => authRequest("request-password-reset", { email, redirectTo: "/reset-password" }))
    },
    onSubmit: ({ value }) => setSentTo(value.email)
  })
  return (
    <EntryFrame
      title={isSent ? "Check your email" : "Forgot your password?"}
      about={
        isSent
          ? `If ${sentTo} has an account, a link to choose a new password is on its way.`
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
        <EntryForm form={form}>
          <EmailField form={form} />
          <SubmitButton form={form} busy="Sending…">
            Send link
          </SubmitButton>
          <p className="entry-switch">
            <Link to="/sign-in" className="text-link">
              Back to sign in
            </Link>
          </p>
        </EntryForm>
      )}
    </EntryFrame>
  )
}
