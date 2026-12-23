const encoder = new TextEncoder()

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** A hash of some values, for a unique index that couldn't hold them all, or to stand in for an address. */
export async function hashOf(values: readonly string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(values)))
  return base64url(new Uint8Array(digest))
}

/** A code nobody can guess, 32 random bytes long. */
export function randomCode(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}
