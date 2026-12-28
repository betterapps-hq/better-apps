// Signatures as Standard Webhooks describes them: https://www.standardwebhooks.com
import { fromBase64, toBase64 } from "./base64.js"

const encoder = new TextEncoder()
const secretPrefix = "whsec_"

/** The shortest secret that Standard Webhooks allows, in bytes. */
const shortestSecret = 24

/** Makes a secret of 32 random bytes. */
export const createSecret = (): string => `${secretPrefix}${toBase64(crypto.getRandomValues(new Uint8Array(32)))}`

/** The bytes of a secret, or `null` for a text that isn't one. */
function readSecret(secret: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = fromBase64(secret.startsWith(secretPrefix) ? secret.slice(secretPrefix.length) : secret)
    return bytes.length >= shortestSecret ? bytes : null
  } catch {
    return null
  }
}

type Signed = {
  id: string
  /** In seconds, as the header has it. */
  timestamp: string
  body: string | Uint8Array<ArrayBuffer>
}

async function hashWith(key: Uint8Array<ArrayBuffer>, { id, timestamp, body }: Signed): Promise<Uint8Array> {
  const start = encoder.encode(`${id}.${timestamp}.`)
  const rest = typeof body === "string" ? encoder.encode(body) : body
  const content = new Uint8Array(start.length + rest.length)
  content.set(start)
  content.set(rest, start.length)
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", hmac, content))
}

/** The `Webhook-Signature` header: one signature for each secret. */
export async function sign(secrets: readonly string[], signed: Signed): Promise<string> {
  const signatures = await Promise.all(
    secrets.map(async (secret) => {
      const key = readSecret(secret)
      if (!key) {
        throw new Error("A webhook secret starts with whsec_ and has at least 24 bytes.")
      }
      return `v1,${toBase64(await hashWith(key, signed))}`
    })
  )
  return signatures.join(" ")
}

/** Compares in constant time: it always looks at every byte. */
function isSame(made: Uint8Array, sent: Uint8Array): boolean {
  let difference = Math.abs(made.length - sent.length)
  for (const [index, byte] of made.entries()) {
    difference += Math.abs(byte - (sent[index] ?? 0))
  }
  return difference === 0
}

function readSignatures(header: string): Uint8Array[] {
  return header.split(" ").flatMap((part) => {
    const [version, text = ""] = part.split(",")
    try {
      return version === "v1" ? [fromBase64(text)] : []
    } catch {
      return []
    }
  })
}

/**
 * Whether one of the secrets made one of the signatures in a header. Texts that aren't secrets don't count, and with
 * nothing else it throws. The content is hashed once for each secret, however many signatures a stranger sends.
 */
export async function isSigned(secrets: readonly string[], signed: Signed, header: string): Promise<boolean> {
  const keys = secrets.flatMap((secret) => readSecret(secret) ?? [])
  if (keys.length === 0) {
    throw new Error("None of these is a webhook secret. One starts with whsec_.")
  }
  const sent = readSignatures(header)
  let isRight = false
  for (const key of keys) {
    const made = await hashWith(key, signed)
    for (const signature of sent) {
      isRight = isSame(made, signature) || isRight
    }
  }
  return isRight
}
