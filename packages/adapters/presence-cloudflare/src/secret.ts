/** The fewest characters a secret may have. */
export const secretLength = 32

/** Something the app sets, or reads when it's needed, such as from its environment. */
export type Setting = string | undefined | (() => string | undefined)

export const read = (setting: Setting): string | undefined => (typeof setting === "function" ? setting() : setting)

/** The secret both apps have, or `null` when it's missing or too short to protect anything. */
export function readSecret(setting: Setting): string | null {
  const secret = read(setting)
  return secret && secret.length >= secretLength ? secret : null
}

/** Compares two texts in a time that says nothing about where they differ. */
export async function isSame(given: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const algorithm = { name: "HMAC", hash: "SHA-256" }
  // Signing both with a key nobody knows leaves the time nothing to say about the texts themselves.
  const key = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), algorithm, false, [
    "sign",
    "verify"
  ])
  const signature = await crypto.subtle.sign(algorithm, key, encoder.encode(expected))
  return crypto.subtle.verify(algorithm, key, signature, encoder.encode(given))
}
