import { Button } from "@buildkitgg/shadcn"
import type { ComponentProps } from "react"

/**
 * A confirmation's button. The app only asks before it cancels, deletes or removes something, so the one that goes ahead
 * is always the destructive one.
 */
export function ConfirmButton({ variant = "default", ...button }: ComponentProps<typeof Button>) {
  return <Button variant={variant === "default" ? "destructive" : variant} {...button} />
}
