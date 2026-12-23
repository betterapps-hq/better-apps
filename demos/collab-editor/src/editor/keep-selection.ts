import type { PointerEvent } from "react"

/** For a press on a tool: leaves the words selected, and a phone's keyboard up. */
export function keepSelection(event: PointerEvent) {
  if (!(event.target instanceof HTMLInputElement)) {
    event.preventDefault()
  }
}
