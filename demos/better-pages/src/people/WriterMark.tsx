import { SelectedLine } from "../editor/SelectedLine"
import { useRecently } from "../useRecently"
import { CaretMark } from "./CaretMark"
import { styleOf } from "./inks"
import type { PlacedCaret } from "./useCarets"
import { useInkOf } from "./useInkOf"

/** Milliseconds a name that covers other words stays after its owner moves or types. */
const nameMs = 3000

/** Where someone is writing: their caret, and all the lines they've selected. */
export function WriterMark({ person, caret, spot, lines }: PlacedCaret) {
  const inkOf = useInkOf()
  const hasMoved = useRecently(String(caret.at), nameMs)
  const isNamed = !person.metadata?.isPointing && (hasMoved || spot.isAtEnd || lines.length > 0)
  const onCaretLine = lines.find(({ y }) => Math.abs(y - spot.y) < spot.height / 2)
  return (
    <div style={styleOf(inkOf(person.userId))}>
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
