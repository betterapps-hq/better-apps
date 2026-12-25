import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { useAppForm } from "../forms/useAppForm"
import { useAction } from "../lib/useAction"
import { createOrganization } from "../session/createOrganization"

interface NewOrganizationDialogProps {
  onClose: () => void
}

/** Makes another organization, and opens it. */
export function NewOrganizationDialog({ onClose }: NewOrganizationDialogProps) {
  const { writeError, run } = useAction()
  const form = useAppForm({
    defaultValues: { name: "" },
    onSubmit: async ({ value }) => {
      if (await run(() => createOrganization(value.name))) {
        // A full load, so nothing loaded for the other organization stays in the browser.
        window.location.assign("/")
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New organization</DialogTitle>
          <DialogDescription>It has its own calendar, bookings, links and domains.</DialogDescription>
        </DialogHeader>
        <form.AppForm>
          <form.Form className="stack gap-6">
            <form.AppField name="name">
              {({ Text }) => (
                <Text
                  label="Name"
                  autoComplete="organization"
                  hint="People see it on your booking pages."
                  maxLength={80}
                  required
                />
              )}
            </form.AppField>
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Creating">Create organization</form.Submit>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
