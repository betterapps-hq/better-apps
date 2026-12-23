import type { Editor } from "@tiptap/react"
import { useEffect, useRef } from "react"
import { topBarHeight } from "../layout"
import { FormatButtons } from "./format-buttons"
import { spotOf } from "./geometry"
import { keepSelection } from "./keep-selection"
import { useIsSelecting } from "./use-is-selecting"
import { useOnPage } from "./use-on-page"

interface SelectionToolbarProps {
  editor: Editor
}

/** Pixels, as in `styles/tools.css`. */
const toolbarHeight = 46
const gap = 10

/** Above the first selected word, or below the last one where the top bar would cover it. */
function placeToolbar({ state, view }: Editor) {
  const { from, to, empty, $from } = state.selection
  if (empty || $from.parent.type.name === "title") {
    return null
  }
  const first = spotOf(view, from)
  const above = first.y - gap - toolbarHeight
  const last = spotOf(view, to)
  const isCovered = view.dom.getBoundingClientRect().top + above < topBarHeight
  return { x: first.x, y: isCovered ? last.y + last.height + gap : above }
}

/** The format buttons, beside the selected words. */
export function SelectionToolbar({ editor }: SelectionToolbarProps) {
  const place = useOnPage(editor, placeToolbar)
  const isShown = !useIsSelecting(editor) && place !== null
  const toolbar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isShown) {
      return undefined
    }
    // Otherwise Tab would go through every to-do in the letter first.
    const goToTools = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        toolbar.current?.querySelector("button")?.focus()
      }
    }
    const letter = editor.view.dom
    letter.addEventListener("keydown", goToTools, { capture: true })
    return () => letter.removeEventListener("keydown", goToTools, { capture: true })
  }, [editor, isShown])

  if (!isShown) {
    return null
  }
  return (
    <div
      ref={toolbar}
      className="selection-toolbar"
      style={{ left: `min(${place.x}px, 100% - 21rem)`, top: place.y }}
      onPointerDown={keepSelection}
    >
      <FormatButtons editor={editor} />
    </div>
  )
}
