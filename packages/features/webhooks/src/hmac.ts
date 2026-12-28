// HMAC-SHA256 with the Web Crypto that browsers, Workers and Node all have.

const encoder = new TextEncoder()

/** One text or some bytes after another. */
export function joinBytes(parts: readonly (string | Uint8Array)[]): Uint8Array<ArrayBuffer> {
  const all = parts.map((part) => (typeof part === "string" ? encoder.encode(part) : part))
  const joined = new Uint8Array(all.reduce((length, part) => length + part.length, 0))
  let at = 0
  for (const part of all) {
    joined.set(part, at)
    at += part.length
  }
  return joined
}

export async function hash(key: Uint8Array<ArrayBuffer>, content: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", hmac, content))
}

/** Compares in constant time: it always looks at every byte. */
function isSame(made: Uint8Array, sent: Uint8Array): boolean {
  let difference = Math.abs(made.length - sent.length)
  for (const [index, byte] of made.entries()) {
    difference += Math.abs(byte - (sent[index] ?? 0))
  }
  return difference === 0
}

/**
 * Whether one of the keys made one of the signatures. The content is hashed once for each key, however many signatures a
 * stranger sends.
 */
export async function isSignedWith(
  keys: readonly Uint8Array<ArrayBuffer>[],
  content: Uint8Array<ArrayBuffer>,
  signatures: readonly Uint8Array[]
): Promise<boolean> {
  let isRight = false
  for (const key of keys) {
    const made = await hash(key, content)
    for (const signature of signatures) {
      isRight = isSame(made, signature) || isRight
    }
  }
  return isRight
}
