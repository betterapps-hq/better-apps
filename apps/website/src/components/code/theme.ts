/** The colors of code samples. Only what helps someone skim gets a color of its own. */
export const theme = {
  name: "better-apps",
  type: "dark" as const,
  colors: { "editor.background": "#1d2038", "editor.foreground": "#e4e8f8" },
  tokenColors: [
    { scope: ["keyword.control", "storage"], settings: { foreground: "#99a1c9" } },
    { scope: ["storage.type.function.arrow"], settings: { foreground: "#e4e8f8" } },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: "#a9cbff" } },
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#8f97bd" } }
  ]
}

/** Puts a background behind some lines, counted from 1. */
export function tintLines(colors: Record<number, string>) {
  return {
    name: "tint-lines",
    line(node: { properties: Record<string, unknown> }, line: number) {
      const color = colors[line]
      if (color) {
        node.properties.style = `background:${color}`
      }
    }
  }
}
