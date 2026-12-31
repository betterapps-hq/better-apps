import { crc32 } from "node:zlib"
import { expect, it, vi } from "vite-plus/test"
import { toStream } from "./toStream"
import { zip } from "./zip.server"

const file = (name: string, words: string) => ({
  name,
  modifiedAt: new Date("2027-01-12T14:30:08Z"),
  read: async () => new TextEncoder().encode(words)
})

/** Reads a zip file the way programs do: from the index at its end. */
function unzip(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer)
  const text = (from: number, length: number) => new TextDecoder().decode(bytes.slice(from, from + length))
  const end = bytes.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  let at = view.getUint32(end + 16, true)
  return Array.from({ length: view.getUint16(end + 10, true) }, () => {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const [time, day] = [view.getUint16(at + 12, true), view.getUint16(at + 14, true)]
    const [checksum, size] = [view.getUint32(at + 16, true), view.getUint32(at + 24, true)]
    const nameSize = view.getUint16(at + 28, true)
    const name = text(at + 46, nameSize)
    const start = view.getUint32(at + 42, true)
    expect(view.getUint32(start, true)).toBe(0x04034b50)
    expect(text(start + 30, nameSize)).toBe(name)
    const body = bytes.slice(start + 30 + nameSize, start + 30 + nameSize + size)
    expect(crc32(body)).toBe(checksum)
    at += 46 + nameSize
    return { name, words: new TextDecoder().decode(body), time, day }
  })
}

it("makes a zip file with every file in it", async () => {
  const made = zip([file("38 My gran’s toaster.jpg", "toaster"), file("37 Bear.jpg", "")])
  const files = unzip(new Uint8Array(await new Response(made).arrayBuffer()))
  expect(files.map(({ name, words }) => ({ name, words }))).toEqual([
    { name: "38 My gran’s toaster.jpg", words: "toaster" },
    { name: "37 Bear.jpg", words: "" }
  ])
  // 2:30:08 PM on January 12, 2027.
  expect(files[0]).toMatchObject({ time: 0b01110_011110_00100, day: 0b0101111_0001_01100 })
})

it("stops reading when whoever downloads it leaves", async () => {
  const read = vi.fn<() => Promise<Uint8Array<ArrayBuffer>>>(async () => new Uint8Array(1))
  const reader = zip(Array.from({ length: 9 }, () => ({ ...file("a", ""), read }))).getReader()
  await reader.read()
  await reader.cancel()
  expect(read.mock.calls.length).toBeLessThan(3)
})

it("stops what can’t be stopped early too", async () => {
  const parts = { [Symbol.asyncIterator]: () => ({ next: async () => ({ done: false as const, value: 1 }) }) }
  await expect(toStream(parts).cancel()).resolves.toBeUndefined()
})
