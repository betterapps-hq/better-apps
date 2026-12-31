import type { CSSProperties } from "react"
import { paletteOf } from "./color"

/** A form's color and the shades of it, for everything inside. The class `form-colors` puts them on its controls. */
export function formColors(color: string): CSSProperties {
  const { fill, onFill, strong, onStrong, soft } = paletteOf(color)
  return {
    "--form-fill": fill,
    "--form-on-fill": onFill,
    "--form-strong": strong,
    "--form-on-strong": onStrong,
    "--form-soft": soft
  }
}
