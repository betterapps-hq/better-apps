import type { Editor } from "@tiptap/react"
import { selectedLines, spotOf } from "./geometry"
import { SelectedLine } from "./selected-line"
import { useOnPage } from "./use-on-page"

interface OwnMarkProps {
  editor: Editor
}

const findOwn = ({ state: { selection }, view, isFocused }: Editor) => ({
  spot: isFocused ? spotOf(view, selection.head) : null,
  isSelecting: !selection.empty,
  // The browser shows what's selected only until the focus goes to a tool.
  lines: isFocused ? [] : selectedLines(view, selection)
})

/** The viewer's caret, as wide as everyone else's, and what they've selected while they use a tool on it. */
export function OwnMark({ editor }: OwnMarkProps) {
  const own = useOnPage(editor, findOwn)
  if (!own) {
    return null
  }
  const { spot, isSelecting, lines } = own
  return (
    <div className="marks" aria-hidden="true">
      {lines.map((line) => (
        <SelectedLine key={line.y} line={line} />
      ))}
      {/* A new element each time it moves, so it's solid again before it blinks. */}
      {spot && (
        <div
          key={`${spot.x} ${spot.y}`}
          className="own-caret"
          style={{ translate: `${spot.x}px ${spot.y}px`, height: spot.height }}
          data-selecting={isSelecting || undefined}
        />
      )}
    </div>
  )
}
