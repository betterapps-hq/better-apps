import { SelectedLine } from "../editor/selected-line"
import { useRecently } from "../use-recently"
import { CaretMark } from "./caret-mark"
import { colorsOf } from "./person"
import type { PlacedCaret } from "./use-carets"

/** Milliseconds a name that covers other words stays after its owner moves or types. */
const nameMs = 3000

/** Where someone is writing: their caret, and all the lines they've selected. */
export function WriterMark({ person, caret, spot, lines }: PlacedCaret) {
  const hasMoved = useRecently(String(caret.at), nameMs)
  const isNamed = !person.metadata?.isPointing && (hasMoved || spot.isAtEnd || lines.length > 0)
  const onCaretLine = lines.find(({ y }) => Math.abs(y - spot.y) < spot.height / 2)
  return (
    <div style={colorsOf(person)}>
      {lines
        .filter((line) => line !== onCaretLine)
        .map((line) => (
          <SelectedLine key={line.y} line={line} />
        ))}
      {/* A caret glides along its line. On another line it's a new element, so it goes there at once. */}
      <CaretMark key={spot.y} person={person} caret={caret} spot={spot} selected={onCaretLine} isNamed={isNamed} />
    </div>
  )
}
