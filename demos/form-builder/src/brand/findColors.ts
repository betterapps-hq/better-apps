import { readImage } from "../lib/readImage"

/** A color found in a picture, and how much of it there is. */
interface Found {
  parts: [red: number, green: number, blue: number]
  pixels: number
}

/** How many pixels wide and high the picture is looked at. */
const side = 72

const distance = (one: Found, other: Found) =>
  Math.hypot(...one.parts.map((part, at) => part / one.pixels - other.parts[at]! / other.pixels))

const toHex = ({ parts, pixels }: Found) =>
  `#${parts
    .map((part) =>
      Math.round(part / pixels)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`.toUpperCase()

/**
 * The main colors of a list of pixels, most of it first. Clear pixels and white ones don't count, since they're the
 * paper around a logo rather than the logo.
 */
export function mainColors(pixels: Uint8ClampedArray, most = 3): string[] {
  const shades = new Map<number, Found>()
  for (let at = 0; at < pixels.length; at += 4) {
    const [red, green, blue, alpha] = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!, pixels[at + 3]!]
    if (alpha < 200 || Math.min(red, green, blue) > 244) {
      continue
    }
    // Sixteen steps of each part, so shades that look the same are counted together.
    const key = Math.floor(red / 16) * 256 + Math.floor(green / 16) * 16 + Math.floor(blue / 16)
    const shade = shades.get(key) ?? { parts: [0, 0, 0], pixels: 0 }
    shade.parts = [shade.parts[0] + red, shade.parts[1] + green, shade.parts[2] + blue]
    shade.pixels += 1
    shades.set(key, shade)
  }
  const colors: Found[] = []
  for (const shade of [...shades.values()].toSorted((a, b) => b.pixels - a.pixels)) {
    const near = colors.find((color) => distance(color, shade) < 72)
    if (!near) {
      colors.push(shade)
    }
  }
  const counted = colors.reduce((sum, color) => sum + color.pixels, 0)
  // What's left of soft edges between two colors isn't a color of the logo.
  return colors
    .filter((color) => color.pixels > counted * 0.03)
    .slice(0, most)
    .map(toHex)
}

/** The main colors of a logo, found in the browser. Empty when it can't be read. */
export async function findColors(logo: Blob): Promise<string[]> {
  try {
    const image = await readImage(logo)
    const canvas = document.createElement("canvas")
    canvas.width = side
    canvas.height = side
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) {
      return []
    }
    context.drawImage(image, 0, 0, side, side)
    return mainColors(context.getImageData(0, 0, side, side).data)
  } catch {
    return []
  }
}
