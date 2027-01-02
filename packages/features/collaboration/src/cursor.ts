export type Cursor = { x: number; y: number; target: string; width: number; height: number; at: number; since: number }
export function cursorFrame(next: Cursor | null, previous: Cursor | null, sequence: number) {
  if (!next) {
    return Uint8Array.of(18)
  }
  const full =
    !previous || next.target !== previous.target || next.width !== previous.width || next.height !== previous.height
  const target = full ? new TextEncoder().encode(next.target) : new Uint8Array()
  if (
    target.length > 1024 ||
    ![next.x, next.y, next.at, next.since, next.width, next.height].every(Number.isFinite) ||
    next.x < 0 ||
    next.x > 1 ||
    next.y < 0 ||
    next.y > 1 ||
    next.width < 0 ||
    next.width > 65535 ||
    next.height < 0 ||
    next.height > 65535
  ) {
    throw new RangeError("Invalid cursor.")
  }
  const bytes = new Uint8Array(full ? 21 + target.length : 15)
  const out = new DataView(bytes.buffer)
  bytes[0] = full ? 17 : 16
  out.setUint16(1, sequence, true)
  out.setUint32(3, Math.round(next.at * 100), true)
  out.setUint32(7, Math.round(next.since * 100), true)
  out.setUint16(11, Math.round(next.x * 1000), true)
  out.setUint16(13, Math.round(next.y * 1000), true)
  if (full) {
    out.setUint16(15, next.width, true)
    out.setUint16(17, next.height, true)
    out.setUint16(19, target.length, true)
    bytes.set(target, 21)
  }
  return bytes
}
export function readCursor(bytes: Uint8Array, prior: (id: number) => Cursor | null) {
  let i = 1,
    id = 0,
    scale = 1
  for (;;) {
    if (i > 5 || i >= bytes.length) {
      throw new Error("Malformed cursor id.")
    }
    const b = bytes[i++]!
    id += (b % 128) * scale
    if (b < 128) {
      break
    }
    scale *= 128
  }
  if (bytes[0] === 18) {
    return { id, cursor: null }
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset + i - 1, bytes.length - i + 1)
  const full = bytes[0] === 17
  const last = prior(id)
  if (
    (!full && (!last || bytes[0] !== 16 || v.byteLength !== 15)) ||
    (full && v.byteLength !== 21 + v.getUint16(19, true))
  ) {
    throw new Error("Missing cursor target.")
  }
  return {
    id,
    cursor: {
      x: v.getUint16(11, true) / 1000,
      y: v.getUint16(13, true) / 1000,
      at: v.getUint32(3, true) / 100,
      since: v.getUint32(7, true) / 100,
      width: full ? v.getUint16(15, true) : last!.width,
      height: full ? v.getUint16(17, true) : last!.height,
      target: full ? new TextDecoder().decode(bytes.subarray(i + 20)) : last!.target
    }
  }
}

/** Smooth continuous fast movement for one sample. Keep slow movement and new gestures immediate. */
export function smoothCursor(draw: (point: Cursor | null) => void) {
  let last: Cursor | null = null,
    displayed: Cursor | null = null,
    received = 0,
    jitter = 0,
    frame = 0
  let duration = 0
  let start: Cursor | null = null
  function position(time: number) {
    if (!start || !last || !duration) {
      return last
    }
    const t = Math.min(1, Math.max(0, (time - received) / duration))
    return { ...last, x: start.x + (last.x - start.x) * t, y: start.y + (last.y - start.y) * t }
  }
  function show(p: Cursor | null) {
    displayed = p
    draw(p)
  }
  return (next: Cursor | null) => {
    const now = performance.now(),
      old = last,
      from = frame ? position(now) : displayed
    if (frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
    const elapsed = now - received
    last = next
    received = now
    if (
      !from ||
      !old ||
      !next ||
      old.target !== next.target ||
      next.since > old.at ||
      next.at <= old.at ||
      elapsed > 180 ||
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      jitter = 0
      duration = 0
      show(next)
      return
    }
    jitter = Math.min(45, Math.max(jitter * 0.75, Math.abs(elapsed - (next.at - old.at))))
    const interval = next.at - old.at
    const distance = Math.hypot((next.x - old.x) * next.width, (next.y - old.y) * next.height)
    const glide = interval > 0 && interval <= 65 && distance >= Math.max(4, interval * 0.35)
    duration = Math.max(glide ? Math.min(26, interval) : 0, jitter < 8 ? 0 : jitter)
    start = from
    if (!duration) {
      show(next)
      return
    }
    function advance(time: number) {
      show(position(time))
      frame = time - now < duration ? requestAnimationFrame(advance) : 0
    }
    frame = requestAnimationFrame(advance)
  }
}
