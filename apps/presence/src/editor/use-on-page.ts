import { onLayoutChange } from "@better-apps/anchors/dom"
import type { Editor } from "@tiptap/react"
import { useLayoutEffect, useRef, useState } from "react"

/**
 * Reads something from where the letter's words are on the page, and reads it again whenever they may have moved or been
 * selected. `read` gets what it found last, and what it returns has to be plain values.
 */
export function useOnPage<Found>(editor: Editor, read: (editor: Editor, before: Found | null) => Found): Found | null {
  const [found, setFound] = useState<Found | null>(null)
  const update = useRef<() => void>(undefined)

  useLayoutEffect(() => {
    update.current = () => {
      if (!editor.isDestroyed) {
        setFound((before) => {
          const next = read(editor, before)
          return JSON.stringify(next) === JSON.stringify(before) ? before : next
        })
      }
    }
    update.current()
  }, [editor, read])

  useLayoutEffect(() => {
    const run = () => update.current?.()
    const stopWatching = onLayoutChange(editor.view.dom, run)
    editor.on("transaction", run)
    editor.on("focus", run)
    editor.on("blur", run)
    return () => {
      stopWatching()
      editor.off("transaction", run)
      editor.off("focus", run)
      editor.off("blur", run)
    }
  }, [editor])

  return found
}
