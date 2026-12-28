import { Button } from "@buildkitgg/shadcn"
import { FormError } from "@buildkitgg/shadcn-tanstack-form"
import { useStore, type AnyFormApi } from "@tanstack/react-form"
import type { ReactNode } from "react"

interface SubmitButtonProps {
  form: AnyFormApi
  /** What it says while it works, such as "Signing in…". */
  busy: string
  children: ReactNode
}

/** The button at the end of a form, with what went wrong above it. */
export function SubmitButton({ form, busy, children }: SubmitButtonProps) {
  // Also once it worked, until the next page is there.
  const isBusy = useStore(form.store, ({ isSubmitting, isSubmitSuccessful }) => isSubmitting || isSubmitSuccessful)
  return (
    <>
      <FormError form={form} />
      {/* aria-disabled rather than disabled, so the button keeps focus while it works. The form would take a second
          press, and Enter in a field presses the button too. */}
      <Button
        type="submit"
        size="lg"
        aria-disabled={isBusy}
        onClick={(event) => {
          if (isBusy) {
            event.preventDefault()
          }
        }}
      >
        {isBusy ? busy : children}
      </Button>
    </>
  )
}
