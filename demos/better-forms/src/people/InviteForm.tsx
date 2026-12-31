import { FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { checkEmail, checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { InvitationLink } from "./InvitationLink"
import { RoleChoice } from "./RoleChoice"
import type { Role } from "./roles"

interface InviteFormProps {
  /** Whether it's in a dialog, which puts the cursor in its first field. */
  isInDialog?: boolean
}

/** Invites someone by their email, and gives the link to send them. */
export function InviteForm({ isInDialog = false }: InviteFormProps) {
  const router = useRouter()
  const { writeError, run } = useAction()
  const [made, setMade] = useState<{ id: string; email: string } | null>(null)
  const form = useAppForm({
    defaultValues: { email: "", role: "member" as Role },
    onSubmit: async ({ value: { email, role } }) => {
      await run(async () => {
        // Someone who's invited already gets another 7 days.
        const invitation = await authClient.organization.inviteMember({ email: email.trim(), role, resend: true })
        setMade({ id: invitation.id, email: invitation.email })
        await router.invalidate({ sync: true })
      })
    }
  })

  if (made) {
    return (
      <InvitationLink
        {...made}
        onNext={() => {
          form.reset()
          setMade(null)
        }}
      />
    )
  }
  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <InputField
            form={form}
            name="email"
            label="Their email"
            type="email"
            placeholder="name@example.com"
            autoComplete="off"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- A dialog has to move the focus into itself, and this is all it asks.
            autoFocus={isInDialog}
            validators={{ onSubmit: checkGiven("Enter their email.", checkEmail) }}
          />
          <form.Field name="role">
            {({ state, handleChange }) => <RoleChoice value={state.value} onPick={handleChange} />}
          </form.Field>
          <form.Refusal error={writeError} />
          <form.Submit busy="Making the invitation" className="button-wide button-big">
            Make the invitation
          </form.Submit>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  )
}
