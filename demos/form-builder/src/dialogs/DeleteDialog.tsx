import { Button, DialogFooter, FieldError, Input } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { useState, type ReactNode } from "react"
import { refusalWords } from "../lib/refusalWords"
import { useAction } from "../lib/useAction"
import { isSameName } from "../lib/words"
import { Sheet } from "./Sheet"

interface DeleteDialogProps {
  /** Such as "Delete “What’s broken?”". */
  title: string
  about: ReactNode
  /** What to type, and how that's asked. */
  name: string
  label: string
  /** What the button says, such as "Delete the form". */
  action: string
  onDelete: () => Promise<unknown>
  onClose: () => void
}

/** Asks for a name before it deletes something with a lot in it, so nobody does that by accident. */
export function DeleteDialog({ title, about, name, label, action, onDelete, onClose }: DeleteDialogProps) {
  const [typed, setTyped] = useState("")
  const { isPending, writeError, run } = useAction()
  const isMeant = isSameName(typed, name)
  return (
    <Sheet title={title} about={about} onClose={onClose}>
      <form
        className="stack gap-6"
        onSubmit={(event) => {
          event.preventDefault()
          if (isMeant) {
            void run(onDelete)
          }
        }}
      >
        <FormField label={label}>
          {(control) => (
            <Input
              autoComplete="off"
              placeholder={name}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              {...control}
            />
          )}
        </FormField>
        {writeError && <FieldError role="alert">{refusalWords(writeError)}</FieldError>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button
            type="submit"
            variant="destructive"
            className="button-bad"
            disabled={!isMeant}
            aria-disabled={isPending}
          >
            {action}
          </Button>
        </DialogFooter>
      </form>
    </Sheet>
  )
}
