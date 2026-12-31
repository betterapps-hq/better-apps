import { Button } from "@buildkitgg/shadcn"
import type { ComponentProps } from "react"

/**
 * A confirmation's button. The app only asks before it deletes, removes or turns something off, so the one that goes
 * ahead is always the destructive one.
 */
export function ConfirmButton({ variant = "default", ...button }: ComponentProps<typeof Button>) {
  return variant === "default" ? (
    <Button variant="destructive" className="button-bad" {...button} />
  ) : (
    <Button variant="ghost" {...button} />
  )
}
