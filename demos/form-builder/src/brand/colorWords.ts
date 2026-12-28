/** The colors that have a name, from light to dark in each hue. */
const names = {
  White: ["#FFFFFF"],
  Cream: ["#F6E7CD", "#FAF3E0", "#EFE3C8"],
  Gray: ["#8A8F98", "#C4C8CF", "#5E636C"],
  Black: ["#16181D", "#000000"],
  Red: ["#D92D20", "#C23B2A", "#E5484D"],
  Maroon: ["#7A1F1F"],
  Pink: ["#F48FB1", "#E91E8C", "#FFC1D6"],
  Berry: ["#A3246B"],
  Orange: ["#F2790F", "#E8590C"],
  Rust: ["#A34A08"],
  Brown: ["#6F4A2B", "#8D6748"],
  Yellow: ["#FFD43B", "#FFE46B", "#E6B400"],
  Olive: ["#7A7A1E"],
  Green: ["#2E9E4F", "#0A7053", "#6BBF59"],
  Mint: ["#A8E6CF"],
  "Dark green": ["#12402B"],
  Teal: ["#0D6A84", "#159A9C"],
  "Light blue": ["#8CC8F0", "#BFE1F6"],
  Blue: ["#2C51D2", "#1E88E5", "#3B5BDB"],
  Navy: ["#17324D", "#14213D", "#1B2A6B"],
  Purple: ["#8A3FC4", "#5F3DC4", "#4A1D7A"],
  Lilac: ["#CDB4F0"]
} as const satisfies Record<string, readonly string[]>

/** How a color looks, as numbers that are as far apart as they look. From Björn Ottosson's Oklab. */
function look(hex: string): [light: number, a: number, b: number] {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const share = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const middle = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  return [
    0.2104542553 * long + 0.793617785 * middle - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * middle + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * middle - 0.808675766 * short
  ]
}

/** What people would call a color, such as "Navy" for `#17324D`. */
export function colorWord(color: string): string {
  const wanted = look(color)
  const named = Object.entries(names).flatMap(([name, shades]) =>
    shades.map((shade) => {
      const [light, a, b] = look(shade)
      // How light it is says less about a color's name than its hue.
      return { name, distance: Math.hypot((light - wanted[0]) * 0.7, a - wanted[1], b - wanted[2]) }
    })
  )
  return named.reduce((near, each) => (each.distance < near.distance ? each : near)).name
}
