import { CircleCheckIcon } from "lucide-react"
import { paletteOf } from "./color"

/** Says that a color can be read, and what changes when it's light. */
export function ReadableNote({ color }: { color: string }) {
  const { isDark, strong } = paletteOf(color)
  return (
    <output className="readable-note">
      <CircleCheckIcon className="icon" />
      {isDark ? (
        "White writing is easy to read on this color."
      ) : (
        <span>
          This color is light, so the writing on it turns dark.
          <span className="readable-shade">
            Buttons and links use a deeper shade
            <span className="swatch" style={{ background: strong }} aria-hidden="true" />
            {strong}
          </span>
        </span>
      )}
    </output>
  )
}
