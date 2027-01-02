export const maxDocument = 8 * 1024 * 1024
export const chunkSize = 65536 - 25
export const tags = {
  open: 64,
  base: 65,
  change: 66,
  applied: 67,
  saved: 68,
  fault: 69,
  retire: 70,
  retired: 71,
  head: 72
} as const
export type Packet = { tag: number; body: Uint8Array }
export function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
export function num(value: number, size: 2 | 4 = 4) {
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  if (size === 2) {
    view.setUint16(0, value, true)
  } else {
    view.setUint32(0, value, true)
  }
  return bytes
}
export function counter(n: bigint) {
  if (n < 0n || n > 9223372036854775807n) {
    throw new RangeError("Document counter out of range.")
  }
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, n, true)
  return bytes
}
export function readCounter(bytes: Uint8Array, offset = 0) {
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getBigInt64(offset, true)
  if (n < 0n) {
    throw new Error("Invalid document counter.")
  }
  return n
}
export function id(hex: string) {
  if (!/^[a-f0-9]{32}$/.test(hex)) {
    throw new Error("Invalid document generation.")
  }
  return Uint8Array.from(hex.match(/../g)!, (part) => Number.parseInt(part, 16))
}
export function hex(bytes: Uint8Array) {
  return Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("")
}
export function* frames(packet: Packet, generation: string) {
  const { tag, body } = packet
  for (let offset = 0; offset < body.length; offset += chunkSize) {
    yield join(
      Uint8Array.of(tag),
      id(generation),
      num(offset),
      num(body.length),
      body.subarray(offset, offset + chunkSize)
    )
  }
}
export function receiver(generation: string) {
  let pending: Packet | undefined
  let next = 0
  let started = 0
  return (bytes: Uint8Array): Packet | undefined => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    const tag = bytes[0]!
    const offset = view.getUint32(17, true)
    const total = view.getUint32(21, true)
    if (
      hex(bytes.subarray(1, 17)) !== generation ||
      total > maxDocument + 4255 ||
      offset !== next ||
      bytes.length - 25 !== Math.min(total - offset, chunkSize) ||
      bytes.length <= 25
    ) {
      throw new Error("Invalid document frame.")
    }
    if (!pending) {
      pending = { tag, body: new Uint8Array(total) }
      started = Date.now()
    }
    if (Date.now() - started >= 30000 || tag !== pending.tag || total !== pending.body.length) {
      throw new Error("Interrupted document transfer.")
    }
    pending.body.set(bytes.subarray(25), offset)
    next += bytes.length - 25
    if (next !== total) {
      return
    }
    const done = pending
    pending = undefined
    next = 0
    return done
  }
}
