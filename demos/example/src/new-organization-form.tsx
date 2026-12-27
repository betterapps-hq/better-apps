import { Button, Field, FieldDescription, FieldError, FieldLabel, Input } from "@buildkitgg/shadcn"
import { useId, useState, type FormEvent, type ReactNode } from "react"
import { createOrganization } from "./create-organization"

interface NewOrganizationFormProps {
  /** Lays out the button that creates it, such as beside one that cancels. */
  children(submit: ReactNode): ReactNode
}

/** Asks for a name, then makes the organization and opens it. */
export function NewOrganizationForm({ children }: NewOrganizationFormProps) {
  const id = useId()
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isCreating, setCreating] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // React sends a form in a dialog to the forms around it too.
    event.stopPropagation()
    if (isCreating) {
      return
    }
    if (!name.trim()) {
      setError("Enter a name.")
      return
    }
    setCreating(true)
    setError(null)
    try {
      await createOrganization(name.trim())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Try again in a moment.")
      setCreating(false)
      return
    }
    // A full load, so nothing loaded for the last organization stays in the browser.
    window.location.assign("/invoices")
  }

  return (
    <form className="stack" onSubmit={(event) => void handleSubmit(event)} noValidate>
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={id}>Name</FieldLabel>
        <Input
          id={id}
          autoComplete="organization"
          maxLength={80}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
        />
        <FieldDescription id={`${id}-hint`}>Customers see it on your invoices.</FieldDescription>
        {error && (
          <FieldError id={`${id}-error`} role="alert">
            {error}
          </FieldError>
        )}
      </Field>
      {/* aria-disabled rather than disabled, so the button keeps focus while it works. */}
      {children(
        <Button type="submit" aria-disabled={isCreating}>
          {isCreating ? "Creating" : "Create organization"}
        </Button>
      )}
    </form>
  )
}
