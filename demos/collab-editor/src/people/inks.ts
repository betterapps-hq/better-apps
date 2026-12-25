import type { CSSProperties } from "react"

/** The colors people write in, by their names in `theme.css`, in the order they join a space. */
const inks = ["rose", "teal", "orange", "blue", "plum", "olive", "slate"] as const

export type Ink = (typeof inks)[number]

/** The color of whoever joined a space at this place in line, counted from 0. After the last it starts over. */
export const inkAt = (place: number): Ink => inks[place % inks.length] ?? "rose"

/** Someone's color, and the lighter one behind words they've selected, for the styles of what belongs to them. */
export const styleOf = (ink: Ink) =>
  ({ "--person": `var(--${ink})`, "--person-tint": `var(--${ink}-tint)` }) as CSSProperties
