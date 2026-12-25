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
import { createOrganization } from "../session/createOrganization"

interface NewOrganizationDialogProps {
  onClose: () => void
}

/** Makes another organization, and opens it. */
export function NewOrganizationDialog({ onClose }: NewOrganizationDialogProps) {
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isBusy) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await createOrganization(name)
    if (failure) {
      setError(failure)
      setBusy(false)
      return
    }
    // A full load, so nothing loaded for the other organization stays in the browser.
    window.location.assign("/")
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New organization</DialogTitle>
          <DialogDescription>It has its own calendar, bookings, links and domains.</DialogDescription>
        </DialogHeader>
        <form className="stack gap-6" onSubmit={(event) => void handleSubmit(event)}>
          <TextField
            label="Name"
            autoComplete="organization"
            hint="People see it on your booking pages."
            maxLength={80}
            required
            value={name}
            onChange={setName}
          />
          {error && <FieldError role="alert">{error}</FieldError>}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" aria-disabled={isBusy}>
              {isBusy ? "Creating" : "Create organization"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
