import { useEffect, type RefObject } from "react"

/**
 * Shares that the viewer has started using their mouse, or taken it away from the page. A caret that moves is shared with
 * the opposite, also when the mouse moves it by selecting words.
 */
export function useSharePointing(
  page: RefObject<HTMLElement | null>,
  isPointing: boolean,
  share: (isPointing: boolean) => void
) {
  useEffect(() => {
    const stop = new AbortController()
    const move = ({ pointerType, buttons, movementX, movementY }: PointerEvent) => {
      // A page that scrolls under a mouse at rest reports a move too.
      if (pointerType === "mouse" && buttons === 0 && (movementX !== 0 || movementY !== 0)) {
        share(true)
      }
    }
    if (isPointing) {
      page.current?.addEventListener("pointerleave", () => share(false), { signal: stop.signal })
    } else {
      page.current?.addEventListener("pointermove", move, { signal: stop.signal })
    }
    return () => stop.abort()
  }, [page, isPointing, share])
}
