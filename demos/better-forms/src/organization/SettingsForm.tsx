import { FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useRouter } from "@tanstack/react-router"
import { checkEmail, checkGiven, checkWebAddress, readWebAddress, writeWebAddress } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import type { Viewer } from "../session/viewer.functions"
import { saveOrganization } from "./organization.functions"

type Organization = NonNullable<Viewer["organization"]>

interface SettingsFormProps {
  organization: Organization
  /** Runs while someone types, to show what it looks like. */
  onChange: (changed: Pick<Organization, "name" | "privacyUrl">) => void
}

/** An organization's name, and how people reach it. */
export function SettingsForm({ organization, onChange }: SettingsFormProps) {
  const router = useRouter()
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: {
      name: organization.name,
      contactEmail: organization.contactEmail ?? "",
      privacyUrl: writeWebAddress(organization.privacyUrl ?? "")
    },
    listeners: {
      onChange: ({ formApi }) => {
        const { name, privacyUrl } = formApi.state.values
        onChange({ name: name.trim() || organization.name, privacyUrl: readWebAddress(privacyUrl) })
      }
    },
    onSubmit: async ({ value: { name, contactEmail, privacyUrl } }) => {
      const isSaved = await run(
        () =>
          saveOrganization({
            data: {
              name: name.trim(),
              contactEmail: contactEmail.trim() || null,
              privacyUrl: readWebAddress(privacyUrl)
            }
          }),
        "Saved"
      )
      if (isSaved) {
        await router.invalidate({ sync: true })
      }
    }
  })
  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          <InputField
            form={form}
            name="name"
            label="Name"
            autoComplete="organization"
            maxLength={80}
            validators={{ onSubmit: checkGiven("Enter a name.") }}
          />
          <InputField
            form={form}
            name="contactEmail"
            label="Where people can write to you"
            type="email"
            placeholder="hello@example.com"
            hint="They see it when a link is turned off, or a form isn’t there anymore."
            validators={{ onSubmit: checkEmail }}
          />
          <InputField
            form={form}
            name="privacyUrl"
            label="Your privacy page"
            inputMode="url"
            placeholder="example.com/privacy"
            hint="Linked at the bottom of each form, next to ours."
            autoCapitalize="none"
            spellCheck={false}
            validators={{ onSubmit: checkWebAddress }}
          />
          <form.Refusal error={writeError} />
          <div>
            <form.Submit busy="Saving">Save changes</form.Submit>
          </div>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  )
}
