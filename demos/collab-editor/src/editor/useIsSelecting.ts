import type { Editor } from "@tiptap/react"
import { useEffect, useState } from "react"

/** Whether words are being selected with the mouse, when a toolbar would be in the way. */
export function useIsSelecting(editor: Editor): boolean {
  const [isSelecting, setIsSelecting] = useState(false)
  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    const end = () => setIsSelecting(false)
    editor.view.dom.addEventListener("pointerdown", () => setIsSelecting(true), { signal })
    window.addEventListener("pointerup", end, { signal })
    window.addEventListener("pointercancel", end, { signal })
    return () => stop.abort()
  }, [editor])
  return isSelecting
}
