import { Button, FieldError } from "@buildkitgg/shadcn"
import { Form as BuildkitForm, type FormProps } from "@buildkitgg/shadcn-tanstack-form"
import { useStore } from "@tanstack/react-form"
import type { ReactNode } from "react"
import { refusalWords } from "../lib/refusalWords"
import { useFormContext } from "./formContext"

/**
 * Buildkit's form, for the one it's in. Until the page is ready the browser sends the form itself. As a post, that keeps
 * what's in it, such as a password, out of the address.
 */
export function Form(props: Omit<FormProps, "form">) {
  return <BuildkitForm form={useFormContext()} method="post" {...props} />
}

interface SubmitProps {
  children: ReactNode
  /** What it says while it works, such as "Signing in". */
  busy?: string
  /** Whether something it needs is still missing, which its words then say. */
  isDisabled?: boolean
  className?: string
}

export function Submit({ children, busy, isDisabled, className }: SubmitProps) {
  const form = useFormContext()
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting)
  return (
    // aria-disabled rather than disabled, so the button keeps focus while it works.
    <Button
      type="submit"
      className={className}
      disabled={isDisabled}
      aria-disabled={isSubmitting}
      onClick={(event) => {
        // The form would take a second press. Enter in a field presses the button too.
        if (isSubmitting) {
          event.preventDefault()
        }
      }}
    >
      {isSubmitting && busy ? busy : children}
    </Button>
  )
}

/** Why the form wasn't taken. */
export function Refusal({ error }: { error: Error | null }) {
  return error && <FieldError role="alert">{refusalWords(error)}</FieldError>
}
