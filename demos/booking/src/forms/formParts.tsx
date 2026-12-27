import { Button, FieldError } from "@buildkitgg/shadcn"
import { useStore } from "@tanstack/react-form"
import type { ReactNode } from "react"
import { refusalWords } from "../lib/refusalWords"
import { useFormContext } from "./formContext"

interface FormProps {
  className?: string
  children: ReactNode
}

export function Form({ className, children }: FormProps) {
  const form = useFormContext()
  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault()
        // A dialog's form is inside the page's in React's tree, so the page would save too.
        event.stopPropagation()
        void form.handleSubmit()
      }}
    >
      {children}
    </form>
  )
}

interface SubmitProps {
  children: ReactNode
  /** What it says while it works, such as "Signing in". */
  busy?: string
  /** Whether something it needs is still missing, which its words then say. */
  isDisabled?: boolean
}

export function Submit({ children, busy, isDisabled }: SubmitProps) {
  const form = useFormContext()
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting)
  return (
    // aria-disabled rather than disabled, so the button keeps focus while it works.
    <Button type="submit" disabled={isDisabled} aria-disabled={isSubmitting}>
      {isSubmitting && busy ? busy : children}
    </Button>
  )
}

/** Why the form wasn't taken. */
export function Refusal({ error }: { error: Error | null }) {
  return error && <FieldError role="alert">{refusalWords(error)}</FieldError>
}
