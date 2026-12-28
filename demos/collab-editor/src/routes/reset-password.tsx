import { toast } from "@buildkitgg/shadcn"
import { useForm } from "@tanstack/react-form"
import { createFileRoute } from "@tanstack/react-router"
import { ButtonLink } from "../components/ButtonLink"
import { authRequest } from "../session/authRequest"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { NewPasswordField } from "../session/NewPasswordField"
import { SubmitButton } from "../session/SubmitButton"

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
  const navigate = Route.useNavigate()
  const form = useForm({
    defaultValues: { password: "" },
    validators: {
      onSubmitAsync: ({ value }) =>
        failureOf(() => authRequest("reset-password", { newPassword: value.password, token }))
    },
    onSubmit: async () => {
      toast.add({ type: "success", title: "Password saved. Sign in with it." })
      await navigate({ to: "/sign-in" })
    }
  })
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
      <EntryForm form={form}>
        <NewPasswordField form={form} label="New password" />
        <SubmitButton form={form} busy="Saving…">
          Save password
        </SubmitButton>
      </EntryForm>
    </EntryFrame>
  )
}
