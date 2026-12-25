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
import { announce } from "../lib/announce"

interface AddPersonDialogProps {
  /** Gives them a seat, and gives back whether that went through. */
  onAdd: (person: { name: string; email?: string }) => Promise<boolean>
  writeError: Error | null
  onClose: () => void
}

/** Gives someone who walked in a seat in a class. */
export function AddPersonDialog({ onAdd, writeError, onClose }: AddPersonDialogProps) {
  const form = useAppForm({
    defaultValues: { name: "", email: "" },
    onSubmit: async ({ value: { name, email } }) => {
      if (await onAdd({ name, ...(email ? { email } : {}) })) {
        announce(`${name} has a seat`)
        onClose()
      }
    }
  })
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add someone</DialogTitle>
          <DialogDescription>They get a seat, even when it’s full.</DialogDescription>
        </DialogHeader>
        <form.AppForm>
          <form.Form className="stack gap-6">
            <form.AppField name="name">{({ Text }) => <Text label="Name" required maxLength={100} />}</form.AppField>
            <form.AppField name="email">
              {({ Text }) => (
                <Text label="Email" type="email" maxLength={200} hint="Optional. We’ll send them the details." />
              )}
            </form.AppField>
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              <form.Submit>Add to class</form.Submit>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
