// Draws the title cards, full-frame pictures and caption strips, using the browser so any font and language works.
import { readFileSync } from "node:fs"
import { extname } from "node:path"

const escape = (text) => text.replace(/[&<>]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[sign])
const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" }

export const THEME = {
  background: "#141824",
  text: "#ffffff",
  quiet: "#c3c9da",
  font: 'system-ui, "Segoe UI", "Helvetica Neue", "Noto Sans", sans-serif'
}

/** Gives back a function that draws one still as a JPEG. */
export function artist(page, theme) {
  const look = { ...THEME, ...theme }
  const draw = async (body, width, height) => {
    const html = `<!doctype html><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0 }
      body { width: ${width}px; height: ${height}px; background: ${look.background}; color: ${look.text}; font-family: ${look.font}; overflow: hidden }
      .card { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 0 9%; text-align: center }
      h1 { font-size: ${Math.round(width / 23)}px; line-height: 1.15; font-weight: 700; text-wrap: balance }
      p { font-size: ${Math.round(width / 47)}px; line-height: 1.4; color: ${look.quiet}; text-wrap: balance }
      .caption { height: 100%; display: flex; align-items: center; justify-content: center; padding: 0 5%; text-align: center; font-weight: 600; line-height: 1.28; text-wrap: balance }
      img { display: block; width: 100%; height: 100%; object-fit: contain }
    </style><body>${body}</body>`
    const { frameTree } = await page.send("Page.getFrameTree")
    await page.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html })
    await page.js("await document.fonts.ready; await Promise.all([...document.images].map((image) => image.decode()))")
    const { data } = await page.send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 95,
      clip: { x: 0, y: 0, width, height, scale: 1 }
    })
    return Buffer.from(data, "base64")
  }
  return {
    card: ({ title, text }, width, height) =>
      draw(`<div class="card"><h1>${escape(title)}</h1>${text ? `<p>${escape(text)}</p>` : ""}</div>`, width, height),
    image: (file, width, height) => {
      const type = TYPES[extname(file).toLowerCase()]
      if (!type) {
        throw new Error(`${file} has to be one of ${Object.keys(TYPES).join(", ")}.`)
      }
      return draw(`<img src="data:${type};base64,${readFileSync(file).toString("base64")}">`, width, height)
    },
    caption: (text, width, height) => {
      // Long captions take two lines, in smaller letters.
      const size = Math.round(height * (text.length > width / 16 ? 0.27 : 0.33))
      return draw(`<div class="caption" style="font-size: ${size}px"><span>${escape(text)}</span></div>`, width, height)
    }
  }
}
