import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { checkEmail, checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"

interface AddPersonDialogProps {
  /** Gives them a seat. Gives back when it's from, such as "from Tue, Jan 19", or `null` when it was refused. */
  onAdd: (person: { name: string; email?: string }) => Promise<{ from: string } | null>
  writeError: Error | null
  onClose: () => void
}

/** Gives someone who walked in a seat in a class. */
export function AddPersonDialog({ onAdd, writeError, onClose }: AddPersonDialogProps) {
  const form = useAppForm({
    defaultValues: { name: "", email: "" },
    onSubmit: async ({ value: { name, email } }) => {
      const added = await onAdd({ name, ...(email ? { email } : {}) })
      if (added) {
        announce(`${name} has a seat ${added.from}`)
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
            <InputField
              form={form}
              name="name"
              label="Name"
              required
              validators={{ onSubmit: checkGiven("Enter their name.") }}
              maxLength={100}
            />
            <InputField
              form={form}
              name="email"
              label="Email"
              type="email"
              maxLength={200}
              hint="Optional. We’ll send them the details."
              validators={{ onSubmit: checkEmail }}
            />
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
