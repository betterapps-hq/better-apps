import { FieldGroup, toast } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ButtonLink } from "../components/ButtonLink"
import { authRequest } from "../session/authRequest"
import { EntryFrame } from "../session/EntryFrame"
import { NewPasswordField } from "../session/NewPasswordField"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"

/** Where the link in the email about a forgotten password leads. */
export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>): { token?: string | undefined } => ({
    token: typeof search.token === "string" ? search.token : undefined
  }),
  head: () => ({
    meta: [{ title: "Choose a new password | Better Pages" }, { name: "referrer", content: "no-referrer" }]
  }),
  component: ResetPassword
})

function ResetPassword() {
  const { token } = Route.useSearch()
  const [newPassword, setNewPassword] = useState("")
  const { error, isBusy, onSubmit } = useSubmit()
  const navigate = Route.useNavigate()
  const signIn = () => {
    toast.add({ type: "success", title: "Password saved. Sign in with it." })
    void navigate({ to: "/sign-in" })
  }
  if (!token) {
    return (
      <EntryFrame title="This link has expired" about="Links to choose a new password work once, for an hour.">
        <ButtonLink size="lg" to="/forgot-password">
          Send a new link
        </ButtonLink>
      </EntryFrame>
    )
  }
  return (
    <EntryFrame title="Choose a new password" about="You’ll sign in with it from now on.">
      <form onSubmit={onSubmit(() => authRequest("reset-password", { newPassword, token }), signIn)}>
        <FieldGroup>
          <NewPasswordField label="New password" value={newPassword} onChange={setNewPassword} />
          <SubmitButton isBusy={isBusy} error={error}>
            {isBusy ? "Saving…" : "Save password"}
          </SubmitButton>
        </FieldGroup>
      </form>
    </EntryFrame>
  )
}
