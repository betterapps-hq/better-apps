import { expect, it } from "vite-plus/test"
import { fileSize } from "./fileSize"

it.each([
  [12, "1 KB"],
  [2048, "2 KB"],
  [999 * 1024, "999 KB"],
  [1000 * 1024, "1 MB"],
  [1.25 * 1024 * 1024, "1.3 MB"],
  [10 * 1024 * 1024, "10 MB"]
])("says that %d bytes are %s", (bytes, size) => {
  expect(fileSize(bytes)).toBe(size)
})
