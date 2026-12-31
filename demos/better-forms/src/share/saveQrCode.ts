import { encode } from "uqr"

/** How many pixels each square of the code is. With the white edge that phones need, a code is about 1,200 wide. */
const square = 32
const edge = 4

/** Saves a QR code as a picture, to put in a flyer or a newsletter. Gives back whether the browser could. */
export async function saveQrCode(url: string, name: string): Promise<boolean> {
  const { data, size } = encode(url, { ecc: "M", border: edge })
  const canvas = document.createElement("canvas")
  canvas.width = size * square
  canvas.height = size * square
  const context = canvas.getContext("2d")
  if (!context) {
    return false
  }
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = "#000000"
  for (const [y, row] of data.entries()) {
    for (const [x, isDark] of row.entries()) {
      if (isDark) {
        context.fillRect(x * square, y * square, square, square)
      }
    }
  }
  const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (!picture) {
    return false
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL(picture)
  link.download = `QR code ${name.replaceAll(/[\\/:*?"<>|]/g, " ").trim()}.png`
  link.click()
  URL.revokeObjectURL(link.href)
  return true
}
