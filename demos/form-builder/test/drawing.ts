// Drawing in a page's canvas, which happy-dom leaves out.
import { vi, type Mock } from "vite-plus/test"

type Rgb = readonly [red: number, green: number, blue: number]

/** Lets pages draw. Reading what they drew gives back these colors, as much of each. */
export function letPagesDraw(...colors: Rgb[]): { fillRect: Mock<CanvasRect["fillRect"]> } {
  const fillRect = vi.fn<CanvasRect["fillRect"]>()
  vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect,
    drawImage: () => undefined,
    getImageData: () => ({
      data: new Uint8ClampedArray(colors.flatMap((color) => Array.from({ length: 200 }, () => [...color, 255]).flat()))
    })
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((give) => give(new Blob(["picture"])))
  return { fillRect }
}
