const signing = { name: "HMAC", hash: "SHA-256" }

/** Whether a request shows the secret both apps have. The time it takes says nothing about a wrong one. */
export async function isFromApp(request: Request, secret: string): Promise<boolean> {
  // A shorter one could be guessed, and the presence rooms don't take it either.
  if (secret.length < 32) {
    return false
  }
  const encoder = new TextEncoder()
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? ""
  const key = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), signing, false, [
    "sign",
    "verify"
  ])
  const signature = await crypto.subtle.sign(signing, key, encoder.encode(secret))
  return crypto.subtle.verify(signing, key, signature, encoder.encode(given))
}
