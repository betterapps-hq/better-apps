import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven, checkPassword, shortestPassword } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { announce } from "../lib/announce"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"

/** Changes someone's name and password. */
export function AccountDialog({ onClose }: { onClose: () => void }) {
  const viewer = useViewer()
  const router = useRouter()
  const [hasNewPassword, setNewPassword] = useState(false)
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: { name: viewer.name, currentPassword: "", newPassword: "" },
    onSubmit: async ({ value: { name, currentPassword, newPassword } }) => {
      const isSaved = await run(async () => {
        if (hasNewPassword) {
          await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true })
        }
        await authClient.updateUser({ name: name.trim() })
      })
      if (isSaved) {
        onClose()
        announce("Saved")
        await router.invalidate({ sync: true })
      }
    }
  })

  return (
    <Sheet title="Name and password" onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="name"
              label="Name"
              autoComplete="name"
              maxLength={80}
              validators={{ onSubmit: checkGiven("Enter your name.") }}
            />
            {hasNewPassword ? (
              <>
                <form.AppField name="currentPassword" validators={{ onSubmit: checkGiven("Enter your password.") }}>
                  {(field) => <field.PasswordField label="Your password now" autoComplete="current-password" />}
                </form.AppField>
                <form.AppField
                  name="newPassword"
                  validators={{ onSubmit: checkGiven("Enter a new password.", checkPassword) }}
                >
                  {(field) => (
                    <field.PasswordField
                      label="New password"
                      autoComplete="new-password"
                      hint={`At least ${shortestPassword} characters. You’re signed out everywhere else.`}
                    />
                  )}
                </form.AppField>
              </>
            ) : (
              <div>
                <Button variant="ghost" className="button-line" onClick={() => setNewPassword(true)}>
                  Choose a new password
                </Button>
              </div>
            )}
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Saving">Save</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </Sheet>
  )
}
