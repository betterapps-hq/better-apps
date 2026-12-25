import type { Editor } from "@tiptap/react"
import { useEffect, useRef } from "react"
import { coveredAtTop } from "./coveredAtTop"
import { FormatButtons } from "./FormatButtons"
import { spotOf } from "./geometry"
import { keepSelection } from "./keepSelection"
import { useIsSelecting } from "./useIsSelecting"
import { useOnPage } from "./useOnPage"

interface SelectionToolbarProps {
  editor: Editor
  onComment(): void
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
  const isCovered = view.dom.getBoundingClientRect().top + above < coveredAtTop
  return { x: first.x, y: isCovered ? last.y + last.height + gap : above }
}

/** The format buttons, beside the selected words. */
export function SelectionToolbar({ editor, onComment }: SelectionToolbarProps) {
  const place = useOnPage(editor, placeToolbar)
  const isShown = !useIsSelecting(editor) && place !== null
  const toolbar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isShown) {
      return undefined
    }
    // Otherwise Tab would go through every to-do in the page first.
    const goToTools = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        toolbar.current?.querySelector("button")?.focus()
      }
    }
    const page = editor.view.dom
    page.addEventListener("keydown", goToTools, { capture: true })
    return () => page.removeEventListener("keydown", goToTools, { capture: true })
  }, [editor, isShown])

  if (!isShown) {
    return null
  }
  return (
    <div
      ref={toolbar}
      className="selection-toolbar machine"
      style={{ left: `min(${place.x}px, 100% - 28rem)`, top: place.y }}
      onPointerDown={keepSelection}
    >
      <FormatButtons editor={editor} onComment={onComment} />
    </div>
  )
}
