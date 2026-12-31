// The arithmetic behind a brand's color: which writing is readable on it, and a deeper shade for writing on white.

/** The colors to pick from without knowing one's code. The first is Better Forms' own. */
export const brandColors = [
  { name: "Blue", value: "#2C51D2" },
  { name: "Green", value: "#0A7053" },
  { name: "Berry", value: "#A3246B" },
  { name: "Purple", value: "#8A3FC4" },
  { name: "Orange", value: "#A34A08" },
  { name: "Teal", value: "#0D6A84" },
  { name: "Black", value: "#16181D" }
] as const

export const defaultColor = brandColors[0].value

type Rgb = readonly [red: number, green: number, blue: number]

const ink = "#16181D"
const white = "#FFFFFF"
/** For writing on a mid gray, where neither of the others is readable enough. */
const black = "#000000"

/** The least contrast that small writing needs, from WCAG AA. */
const readable = 4.5

const read = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb

const write = (color: Rgb): string =>
  `#${color.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`.toUpperCase()

function luminance(hex: string): number {
  const [red, green, blue] = read(hex).map((part) => {
    const share = part / 255
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }) as unknown as Rgb
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** How far apart two colors are for reading, from 1 to 21. */
export function contrast(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].toSorted((a, b) => b - a) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** One color with some of another in it. */
export function mix(color: string, into: string, share: number): string {
  const other = read(into)
  return write(read(color).map((part, at) => part * (1 - share) + other[at]! * share) as unknown as Rgb)
}

/** The same hue at another lightness, from 0 to 1. Mixing in black instead would turn a cream gray. */
function withLightness(color: string, lightness: number): string {
  const parts = read(color).map((part) => part / 255)
  const [high, low] = [Math.max(...parts), Math.min(...parts)]
  const middle = (high + low) / 2
  if (high === low) {
    return write([lightness * 255, lightness * 255, lightness * 255])
  }
  const saturation = (high - low) / (1 - Math.abs(2 * middle - 1))
  // A pale color can be fully saturated, which is garish once it's dark.
  const reach = Math.min(saturation, 0.7) * (1 - Math.abs(2 * lightness - 1))
  return write(parts.map((part) => (lightness + reach * ((part - low) / (high - low) - 0.5)) * 255) as unknown as Rgb)
}

/** A shade of a color that's readable on a background, as little darker as that takes. */
function deepen(color: string, on: string): string {
  if (contrast(color, on) >= readable) {
    return color.toUpperCase()
  }
  const parts = read(color)
  let lightness = (Math.max(...parts) + Math.min(...parts)) / 510
  let shade = color
  while (contrast(shade, on) < readable && lightness > 0) {
    lightness = Math.max(0, lightness - 0.02)
    shade = withLightness(color, lightness)
  }
  return shade
}

/** Every color a form or poster takes from its brand's one. */
export interface Palette {
  /** The color itself, for large areas. */
  fill: string
  /** Writing on it. */
  onFill: string
  /** Buttons and links on white. The color, or a deeper shade when it's light. */
  strong: string
  onStrong: string
  /** A tint for what's selected, on white. */
  soft: string
  /** Whether white writing is readable on the color. */
  isDark: boolean
}

export function paletteOf(color: string): Palette {
  const isDark = contrast(color, white) >= readable
  const soft = mix(color, white, 0.9)
  const strong = deepen(color, soft)
  const onFill = [white, ink].find((writing) => contrast(color, writing) >= readable) ?? black
  return { fill: color.toUpperCase(), onFill, strong, onStrong: white, soft, isDark }
}

/** What someone typed as a color, such as `2c51d2` or `#25d`, or `null` when it isn't one. */
export function readColor(typed: string): string | null {
  const digits = typed.trim().replace(/^#/, "")
  if (/^[0-9a-f]{3}$/i.test(digits)) {
    return `#${[...digits].map((digit) => digit + digit).join("")}`.toUpperCase()
  }
  return /^[0-9a-f]{6}$/i.test(digits) ? `#${digits}`.toUpperCase() : null
}

/** Such as "Blue" for a color to pick from, or its code. */
export const colorName = (color: string): string =>
  brandColors.find(({ value }) => value === color.toUpperCase())?.name ?? color.toUpperCase()
