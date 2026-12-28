// Keeps secrets unreadable in the database, with AES-GCM. Each is tied to its owner, a destination or a
// connection, so one that's copied to another row can't be read.
import { fromBase64, toBase64 } from "./base64.js"

const encoder = new TextEncoder()
const shortestKey = 32

/** Reads and writes what's encrypted. */
export type Keyring = {
  encrypt(ownerId: string, text: string): Promise<string>
  /** Encrypts what an earlier key stored with the first one. Its mark stays the same. */
  encryptAgain(ownerId: string, stored: string): Promise<string>
  /** Throws an `UnreadableError` when no key opens it. */
  decrypt(ownerId: string, stored: string): Promise<string>
  /** What a text starts with when one of the earlier keys stored it. */
  earlierPrefixes(): Promise<string[]>
}

/** What's stored can't be read: its key is gone, or it belongs to another owner. */
export class UnreadableError extends Error {
  constructor() {
    super("No `encryptionKey` opens this.")
    this.name = "UnreadableError"
  }
}

/** What a stored text keeps when another key encrypts it again. One that somebody enters anew always gets another. */
export const markOf = (stored: string): string => stored.split(".")[1] ?? stored

const hash = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)))

/** Says which key stored a text, without giving the key away. */
const prefixOf = async (key: string) => `${toBase64((await hash(`better-apps webhooks name ${key}`)).slice(0, 6))}.`

const cipherFor = async (key: string) =>
  crypto.subtle.importKey("raw", await hash(`better-apps webhooks ${key}`), "AES-GCM", false, ["encrypt", "decrypt"])

const settings = (iv: Uint8Array<ArrayBuffer>, ownerId: string) => ({
  name: "AES-GCM",
  iv,
  additionalData: encoder.encode(ownerId)
})

/** The app's keys. The first encrypts, and each can read what it stored. */
export function createKeyring(encryptionKey: string | readonly string[]): Keyring {
  const keys = typeof encryptionKey === "string" ? [encryptionKey] : [...(encryptionKey ?? [])]
  const [first] = keys
  if (first === undefined || !keys.every((key) => typeof key === "string" && key.length >= shortestKey)) {
    throw new Error(
      `Webhooks needs an \`encryptionKey\` of at least ${shortestKey} characters. \`openssl rand -base64 32\` makes one.`
    )
  }
  const encryptWith = async (iv: Uint8Array<ArrayBuffer>, ownerId: string, text: string) => {
    const box = await crypto.subtle.encrypt(settings(iv, ownerId), await cipherFor(first), encoder.encode(text))
    return `${await prefixOf(first)}${toBase64(iv)}.${toBase64(new Uint8Array(box))}`
  }
  const decrypt = async (ownerId: string, stored: string) => {
    for (const key of keys) {
      const prefix = await prefixOf(key)
      if (stored.startsWith(prefix)) {
        try {
          const [iv = "", box = ""] = stored.slice(prefix.length).split(".")
          const opened = await crypto.subtle.decrypt(
            settings(fromBase64(iv), ownerId),
            await cipherFor(key),
            fromBase64(box)
          )
          return new TextDecoder().decode(opened)
        } catch {
          throw new UnreadableError()
        }
      }
    }
    throw new UnreadableError()
  }
  return {
    encrypt: async (ownerId, text) => encryptWith(crypto.getRandomValues(new Uint8Array(12)), ownerId, text),
    // The same `iv` with another key is as safe as a new one. With one key, it's only ever used for this very text.
    encryptAgain: async (ownerId, stored) =>
      encryptWith(fromBase64(markOf(stored)), ownerId, await decrypt(ownerId, stored)),
    decrypt,
    earlierPrefixes: async () =>
      Promise.all(
        keys
          .slice(1)
          .filter((key) => key !== first)
          .map(prefixOf)
      )
  }
}
