import type { Cursor } from "@better-apps/presence/react"
import { colorsOf, firstNameOf, type LetterTypes } from "./person"
import { useGlide } from "./use-glide"

/** Someone's mouse cursor, with their name. */
export function Pointer({ person, x, y, at, since }: Cursor<LetterTypes>) {
  const element = useGlide<HTMLDivElement>({ x, y, at, since })
  return (
    <div ref={element} className="pointer" style={colorsOf(person)}>
      <svg width="28" height="28" viewBox="0 0 28 28">
        <path d="M5 3.5 22.5 11.4 14.9 14.3 11.6 22z" />
      </svg>
      <span>{firstNameOf(person)}</span>
    </div>
  )
}
