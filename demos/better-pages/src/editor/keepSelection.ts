import type { MouseEvent } from "react"

/**
 * For a press on a tool: leaves the words selected, and a phone's keyboard up. It cancels `mousedown`, since a cancelled
 * `pointerdown` has no `mousedown` at all, and menus open on that one.
 */
export function keepSelection(event: MouseEvent) {
  if (!(event.target instanceof HTMLInputElement)) {
    event.preventDefault()
  }
}
