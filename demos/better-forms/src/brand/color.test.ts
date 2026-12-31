import { expect, it } from "vite-plus/test"
import { brandColors, colorName, contrast, mix, paletteOf, readColor } from "./color"

/** The least contrast that WCAG AA asks for small writing. */
const readable = 4.5

it("keeps writing readable, whatever the brand’s color is", () => {
  const colors = [...brandColors.map(({ value }) => value), "#FFFFFF", "#000000", "#FFE46B", "#F4F1EA", "#808080"]
  for (const color of colors) {
    const { fill, onFill, strong, onStrong, soft } = paletteOf(color)
    expect(contrast(fill, onFill), `on ${color}`).toBeGreaterThanOrEqual(readable)
    expect(contrast(strong, onStrong), `a button for ${color}`).toBeGreaterThanOrEqual(readable)
    expect(contrast(strong, soft), `a link for ${color}`).toBeGreaterThanOrEqual(readable)
  }
})

it("uses a dark color as it is, and a deeper shade of a light one", () => {
  expect(paletteOf("#2c51d2")).toMatchObject({ fill: "#2C51D2", strong: "#2C51D2", isDark: true })
  const yellow = paletteOf("#FFE46B")
  expect(yellow).toMatchObject({ fill: "#FFE46B", onFill: "#16181D", isDark: false })
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(yellow.strong.slice(at, at + 2), 16))
  expect(red! >= green! && green! > blue!, "still a yellow").toBe(true)
})

it("mixes colors", () => {
  expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#808080")
})

it("reads colors the ways people type them", () => {
  expect(readColor(" #2c51d2 ")).toBe("#2C51D2")
  expect(readColor("25d")).toBe("#2255DD")
  expect(readColor("#2c51")).toBeNull()
  expect(readColor("blue")).toBeNull()
})

it("names the colors to pick from", () => {
  expect(colorName("#2c51d2")).toBe("Blue")
  expect(colorName("#c0ffee")).toBe("#C0FFEE")
})
