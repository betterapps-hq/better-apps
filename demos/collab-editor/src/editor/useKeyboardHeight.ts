import { useSyncExternalStore } from "react"

function subscribe(listener: () => void) {
  const { visualViewport } = window
  visualViewport?.addEventListener("resize", listener)
  visualViewport?.addEventListener("scroll", listener)
  return () => {
    visualViewport?.removeEventListener("resize", listener)
    visualViewport?.removeEventListener("scroll", listener)
  }
}

function read(): number {
  const { innerHeight, visualViewport: seen } = window
  // Zooming in makes the part that's seen smaller too, without a keyboard.
  return seen && seen.scale === 1 ? Math.max(0, Math.round(innerHeight - seen.height - seen.offsetTop)) : 0
}

/** How many pixels of the page a phone's keyboard covers. */
export const useKeyboardHeight = () => useSyncExternalStore(subscribe, read, () => 0)
