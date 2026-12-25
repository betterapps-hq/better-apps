import { Button, FieldError } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"

interface SubmitButtonProps {
  isBusy: boolean
  /** Why the last try failed. */
  error: string | null
  children: ReactNode
}

/** The button at the end of a form, with what went wrong above it. */
export function SubmitButton({ isBusy, error, children }: SubmitButtonProps) {
  return (
    <>
      {error && <FieldError role="alert">{error}</FieldError>}
      {/* aria-disabled rather than disabled, so the button keeps focus while it works. */}
      <Button type="submit" size="lg" aria-disabled={isBusy}>
        {children}
      </Button>
    </>
  )
}
