import { crc32 } from "node:zlib"
import { toStream } from "./toStream"

/** One file for a zip, read when it's its turn so they don't have to be in memory together. */
export interface ZipFile {
  name: string
  modifiedAt: Date
  read: () => Promise<Uint8Array<ArrayBuffer>>
}

const encoder = new TextEncoder()

/** Zip files keep a date in two numbers, from 1980 on and to two seconds. Each packs three parts of so many bits. */
function toZipDate(date: Date) {
  return {
    time: date.getUTCHours() * 2 ** 11 + date.getUTCMinutes() * 2 ** 5 + Math.floor(date.getUTCSeconds() / 2),
    day: Math.max(date.getUTCFullYear() - 1980, 0) * 2 ** 9 + (date.getUTCMonth() + 1) * 2 ** 5 + date.getUTCDate()
  }
}

/** Numbers one after another, each in so many bytes, the smallest first. */
function toBytes(numbers: readonly (readonly [value: number, bytes: 2 | 4])[]): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(numbers.reduce((size, [, bytes]) => size + bytes, 0)))
  let at = 0
  for (const [value, bytes] of numbers) {
    if (bytes === 2) {
      view.setUint16(at, value, true)
    } else {
      view.setUint32(at, value, true)
    }
    at += bytes
  }
  return new Uint8Array(view.buffer)
}

/** The parts of a zip file. Photos are small already, so they go in as they are. */
async function* zipParts(files: readonly ZipFile[]): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const index: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const { name, modifiedAt, read } of files) {
    const body = await read()
    const path = encoder.encode(name)
    const { time, day } = toZipDate(modifiedAt)
    // What it takes to read it, that its name is in UTF-8, how it's packed, its date, checksum and sizes.
    const about = [
      [20, 2],
      [0x0800, 2],
      [0, 2],
      [time, 2],
      [day, 2],
      [crc32(body), 4],
      [body.length, 4],
      [body.length, 4],
      [path.length, 2],
      [0, 2]
    ] as const
    const head = toBytes([[0x04034b50, 4], ...about])
    index.push(toBytes([[0x02014b50, 4], [20, 2], ...about, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), path)
    at += head.length + path.length + body.length
    yield head
    yield path
    yield body
  }
  const indexSize = index.reduce((size, { length }) => size + length, 0)
  yield* index
  yield toBytes([
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [files.length, 2],
    [files.length, 2],
    [indexSize, 4],
    [at, 4],
    [0, 2]
  ])
}

/** Several files as one download. */
export const zip = (files: readonly ZipFile[]) => toStream(zipParts(files))
