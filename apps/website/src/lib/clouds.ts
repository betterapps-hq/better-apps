/** Draws rows of clouds that repeat sideways without a seam. */
import { round } from "./geometry.ts"

interface CloudRow {
  /** Width of the biggest puffs. */
  size: number
  height: number
  /** Changes where the puffs fall. */
  seed: number
  /** The side that faces the light, the side that doesn't, and what the row fades into. */
  lit: string
  shade: string
  low: string
}

interface Puff {
  x: number
  top: number
  radius: number
}

export function mix(from: string, to: string, share: number): string {
  const channel = (color: string, index: number) => Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16)
  const mixed = [0, 1, 2].map((index) => {
    const value = channel(from, index) + (channel(to, index) - channel(from, index)) * share
    return Math.round(value).toString(16).padStart(2, "0")
  })
  return `#${mixed.join("")}`
}

/** A steady stream of numbers from 0 to 1 that is the same on every build. */
function randomFrom(seed: number): () => number {
  let state = seed * 7919 + 13
  return () => {
    state = (state * 16_807) % 2_147_483_647
    return state / 2_147_483_647
  }
}

/** How many pixels the drawing has for each one it takes up, so a picture made from it stays sharp. */
export const detail = 2

/** Space above a row that the tallest puff can reach into, as a share of its size. */
const headroom = 1.15

function puffsAcross(width: number, size: number, raised: number, random: () => number): Puff[] {
  const count = Math.round(width / size)
  return Array.from({ length: count }, (_, index) => {
    const height = random()
    const radius = size * (0.62 + 0.42 * height)
    return {
      x: (index + 0.2 + 0.6 * random()) * (width / count),
      top: -radius * 0.25 - size * 0.62 * height * height - raised,
      radius
    }
  })
}

export function cloudRow({ size, height, seed, lit, shade, low }: CloudRow): { svg: string; width: number } {
  const width = Math.round(1440 / size) * size
  const random = randomFrom(seed)
  const small = size * 0.58
  // The ones that reach highest go first, so the lower ones sit in front of them.
  const puffs = [...puffsAcross(width, size, 0, random), ...puffsAcross(width, small, small * 0.22, random)].toSorted(
    (a, b) => a.top - b.top
  )
  const start = size * headroom
  const shapes = puffs
    .flatMap((puff) =>
      [-width, 0, width]
        .map((offset) => ({ ...puff, x: puff.x + offset }))
        .filter(({ x, radius }) => x + radius > 0 && x - radius < width)
    )
    .map(({ x, top, radius }) => {
      const wave = Math.sin((x / width) * Math.PI * 2 + seed) * size * 0.16
      const [left, y, side] = [x - radius, start + top + wave, radius * 2].map(round)
      return `<rect x="${left}" y="${y}" width="${side}" height="${height}" rx="${round(radius)}"/>`
    })
    .join("")
  const y = (share: number) => round(start + size * share)
  const cap = round((size * 0.8) / height)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width) * detail}" height="${height * detail}" viewBox="0 0 ${round(width)} ${height}">
<linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" y1="${y(-0.7)}" x2="0" y2="${y(1.05)}"><stop offset="0" stop-color="${lit}"/><stop offset=".5" stop-color="${mix(lit, shade, 0.8)}"/><stop offset="1" stop-color="${low}"/></linearGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="${cap}"><stop offset="0" stop-color="${lit}"/><stop offset=".35" stop-color="${lit}" stop-opacity=".7"/><stop offset="1" stop-color="${lit}" stop-opacity="0"/></linearGradient>
<linearGradient id="d" gradientUnits="userSpaceOnUse" x1="0" y1="${y(-0.35)}" x2="0" y2="${y(0.8)}"><stop offset="0" stop-color="${low}" stop-opacity="0"/><stop offset="1" stop-color="${low}"/></linearGradient>
<clipPath id="c">${shapes}</clipPath><g clip-path="url(#c)"><rect width="100%" height="100%" fill="url(#a)"/><g fill="url(#b)">${shapes}</g><rect width="100%" height="100%" fill="url(#d)"/></g></svg>`
  return { svg, width: round(width) }
}
