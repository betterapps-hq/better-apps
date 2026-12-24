import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError
} from "@buildkitgg/shadcn"
import { useState, type FormEvent } from "react"
import { TextField } from "../components/TextField"
import { useAction } from "../lib/useAction"
import { addPerson } from "../scheduling/host.functions"

interface AddPersonDialogProps {
  classId: string
  dateId: string
  onClose: () => void
}

/** Adds someone who walked in to a class date. */
export function AddPersonDialog({ classId, dateId, onClose }: AddPersonDialogProps) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const added = await run(() => addPerson({ data: { classId, dateId, person: { name, email }, isHere: true } }), {
      done: `${name} is here`,
      onRefused: setError
    })
    if (added) {
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add someone</DialogTitle>
          <DialogDescription>They’re checked in for this date, even when it’s full.</DialogDescription>
        </DialogHeader>
        <form className="stack gap-6" onSubmit={(event) => void handleSubmit(event)}>
          <TextField label="Name" required maxLength={100} value={name} onChange={setName} />
          <TextField label="Email" type="email" required maxLength={200} value={email} onChange={setEmail} />
          {error && <FieldError role="alert">{error}</FieldError>}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" aria-disabled={isBusy}>
              Add and check in
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
