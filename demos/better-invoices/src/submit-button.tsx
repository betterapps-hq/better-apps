import { Button } from "@buildkitgg/shadcn"
import { useStore, type AnyFormApi } from "@tanstack/react-form"
import type { ComponentProps, ReactNode } from "react"

interface SubmitButtonProps extends Pick<ComponentProps<typeof Button>, "variant"> {
  /** What `useForm` returned. */
  form: AnyFormApi
  /** What it says while it works, such as "Adding note". It keeps its words without this. */
  busy?: string
  children: ReactNode
}

/** The button that sends a form, once at a time. */
export function SubmitButton({ form, busy, children, variant = "default" }: SubmitButtonProps) {
  const isBusy = useStore(form.store, ({ isSubmitting }) => isSubmitting)
  return (
    // aria-disabled rather than disabled, so the button keeps focus while it works. The form would take a second press,
    // and Enter in a field presses this button too.
    <Button
      type="submit"
      variant={variant}
      aria-disabled={isBusy}
      onClick={(event) => {
        if (isBusy) {
          event.preventDefault()
        }
      }}
    >
      {isBusy && busy ? busy : children}
    </Button>
  )
}
