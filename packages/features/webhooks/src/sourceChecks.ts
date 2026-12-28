// What a kind of source checks a request with.
import { fromBase64 } from "./base64.js"
import { SourceError } from "./errors.js"
import { isSignedWith, joinBytes } from "./hmac.js"

/** How far from now a signed time can be, either way. Stripe and Standard Webhooks both advise this. */
const toleranceSeconds = 5 * 60

/** The bytes a text stands for. Throws when it isn't hexadecimal. */
function fromHex(text: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(text)) {
    throw new Error("This isn't hexadecimal.")
  }
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}

/** The signatures that can be read. A header can have anything in it. */
function readSignatures(signatures: readonly string[], encoding: "hex" | "base64"): Uint8Array[] {
  return signatures.flatMap((text) => {
    try {
      return [encoding === "hex" ? fromHex(text) : fromBase64(text)]
    } catch {
      return []
    }
  })
}

/** What to check a signature with. */
export type SignatureInput = {
  /** Any of them counts. A text is used as it is, so one that stands for bytes goes in as those bytes. */
  secrets: readonly (string | Uint8Array<ArrayBuffer>)[]
  /** What was signed: the body, or parts that are joined, such as `[seconds, ".", body]`. */
  content: Uint8Array<ArrayBuffer> | readonly (string | Uint8Array)[]
  /** What the sender says it is. With several, any of them counts. */
  signature: string | readonly string[]
  encoding: "hex" | "base64"
}

/**
 * Whether the content was signed with one of the secrets, with HMAC-SHA256. It takes as long for a wrong signature as for
 * a right one, so nobody finds out how much of it was right.
 */
export async function isSigned({ secrets, content, signature, encoding }: SignatureInput): Promise<boolean> {
  const keys = secrets.map((secret) => joinBytes([secret]))
  if (keys.some(({ length }) => length === 0)) {
    throw new Error("One of these secrets is empty, so anybody could have signed this.")
  }
  const signed = content instanceof Uint8Array ? content : joinBytes(content)
  return isSignedWith(keys, signed, readSignatures([signature].flat(), encoding))
}

/** Whether a time that was signed is at most 5 minutes from now, either way. Something that isn't a time never is. */
export const isRecent = ({ seconds, now }: { seconds: string | number; now: Date }): boolean =>
  Math.abs(now.getTime() / 1000 - Number(seconds)) <= toleranceSeconds

/** Reads a body that's a JSON object, or refuses it with `INVALID_BODY`. */
export function readJson(body: Uint8Array | string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body))
  } catch {
    throw new SourceError("INVALID_BODY")
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SourceError("INVALID_BODY")
  }
  return value as Record<string, unknown>
}
