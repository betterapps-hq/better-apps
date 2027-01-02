import { domainsRepository } from "@better-apps/domains/react"
import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useNavigate } from "@tanstack/react-router"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"

interface AddDomainDialogProps {
  onClose: () => void
}

/** Adds a domain the organization owns, and goes on to the records it needs. */
export function AddDomainDialog({ onClose }: AddDomainDialogProps) {
  const { mutateAsync: add } = domainsRepository.useAddDomain()
  const navigate = useNavigate()
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: { hostname: "" },
    onSubmit: async ({ value }) => {
      await run(async () => {
        const {
          domain: { id }
        } = await add({ kind: "custom", hostname: value.hostname.trim() })
        await navigate({ to: "/domains/$domainId", params: { domainId: id } })
        onClose()
      })
    }
  })
  return (
    <Sheet title="Add a domain" onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="hostname"
              label="Domain"
              placeholder="forms.example.com"
              hint="Put a word before a domain you own, so your website stays as it is."
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              validators={{ onSubmit: checkGiven("Enter your domain.") }}
            />
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Adding it">Next</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </Sheet>
  )
}
