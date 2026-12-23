import type { CSSProperties } from "react"
import type { Line } from "../editor/geometry"
import { firstNameOf } from "./person"
import type { PlacedCaret } from "./use-carets"
import { useGlide } from "./use-glide"

interface CaretMarkProps extends Pick<PlacedCaret, "person" | "caret" | "spot"> {
  /** What's selected on the caret's line. */
  selected: Line | undefined
  isNamed: boolean
}

/** Pixels a name needs beside its caret. In less, it goes below the line. */
const besideMin = 120

/** Where on its line a selection stays put while the caret at its other end moves. */
const fixedEnd = ({ x, width }: Line, caretX: number) =>
  Math.abs(caretX - x) > Math.abs(caretX - x - width) ? x : x + width

/** Someone's caret with their name on it, and what they've selected up to it. */
export function CaretMark({ person, caret, spot, selected, isNamed }: CaretMarkProps) {
  const element = useGlide<HTMLDivElement>({ x: spot.x, y: spot.y, at: caret.at, since: caret.since })
  const size = {
    "--height": `${spot.height}px`,
    "--room": `${spot.room}px`,
    "--fixed-end": selected && `${fixedEnd(selected, spot.x)}px`
  } as CSSProperties
  return (
    <div ref={element} style={size}>
      {selected && <div className="selected to-caret" data-in-code={selected.isInCode || undefined} />}
      <div
        className="caret"
        data-named={isNamed || undefined}
        data-beside={(spot.isAtEnd && spot.room >= besideMin) || undefined}
      >
        <span className="caret-tab" />
        <span className="caret-name">{firstNameOf(person)}</span>
      </div>
    </div>
  )
}
