import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import { shortLinksRepository } from "../repositories"
import type { FormLink } from "./useFormLinks"

interface RenameLinkDialogProps {
  link: FormLink
  onClose: () => void
}

/** Changes the team's name for a short link. Its address stays. */
export function RenameLinkDialog({ link: { id, address, notes }, onClose }: RenameLinkDialogProps) {
  const { mutateAsync: update } = shortLinksRepository.useUpdateLink(id)
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: { name: notes.name },
    onSubmit: async ({ value }) => {
      const metadata = { ...notes, name: value.name.trim() }
      if (await run(() => update({ linkId: id, metadata }), "The link has a new name")) {
        onClose()
      }
    }
  })

  return (
    <Sheet
      title="Rename the link"
      about={`It still opens at ${address}. Only your team sees its name.`}
      onClose={onClose}
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="name"
              label="Name"
              maxLength={60}
              validators={{ onSubmit: checkGiven("Give the link a name.") }}
            />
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
