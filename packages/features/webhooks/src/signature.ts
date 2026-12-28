// Signatures as Standard Webhooks describes them: https://www.standardwebhooks.com
import { fromBase64, toBase64 } from "./base64.js"
import { hash, isSignedWith, joinBytes } from "./hmac.js"

const secretPrefix = "whsec_"

/** The shortest secret that Standard Webhooks allows, in bytes. */
const shortestSecret = 24

/** Makes a secret of 32 random bytes. */
export const createSecret = (): string => `${secretPrefix}${toBase64(crypto.getRandomValues(new Uint8Array(32)))}`

/** The bytes of a secret, or `null` for a text that isn't one. */
export function readSecret(secret: string, shortest: number = shortestSecret): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = fromBase64(secret.startsWith(secretPrefix) ? secret.slice(secretPrefix.length) : secret)
    return bytes.length >= shortest ? bytes : null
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

const toContent = ({ id, timestamp, body }: Signed) => joinBytes([`${id}.${timestamp}.`, body])

/** The `Webhook-Signature` header: one signature for each secret. */
export async function sign(secrets: readonly string[], signed: Signed): Promise<string> {
  const content = toContent(signed)
  const signatures = await Promise.all(
    secrets.map(async (secret) => {
      const key = readSecret(secret)
      if (!key) {
        throw new Error("A webhook secret starts with whsec_ and has at least 24 bytes.")
      }
      return `v1,${toBase64(await hash(key, content))}`
    })
  )
  return signatures.join(" ")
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

/** Whether one of the keys made one of the signatures in a header. */
export const hasSigned = async (
  keys: readonly Uint8Array<ArrayBuffer>[],
  signed: Signed,
  header: string
): Promise<boolean> => isSignedWith(keys, toContent(signed), readSignatures(header))
