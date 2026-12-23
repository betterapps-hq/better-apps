import type { Line } from "./geometry"

interface SelectedLineProps {
  line: Line
}

/** One line of selected words, behind them. */
export function SelectedLine({ line: { x, y, width, height, isInCode } }: SelectedLineProps) {
  return <div className="selected" style={{ left: x, top: y, width, height }} data-in-code={isInCode || undefined} />
}
