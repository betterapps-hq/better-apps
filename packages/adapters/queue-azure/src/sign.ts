// Makes the token that a request to Azure Service Bus needs, on Web Crypto.
const encoder = new TextEncoder()

/** How long a token works. Azure's clock can be 15 minutes off, and each request has a token of its own. */
const tokenSeconds = 30 * 60

/** Signs for one queue with a policy's key. What it gives works for that queue only, and ends by itself. */
export async function signToken(url: string, { keyName, key }: { keyName: string; key: string }): Promise<string> {
  const resource = encodeURIComponent(url)
  const expiry = Math.floor(Date.now() / 1000) + tokenSeconds
  // The key's text is what signs, and not the bytes that it stands for.
  const algorithm = { name: "HMAC", hash: "SHA-256" }
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), algorithm, false, ["sign"])
  const signature = await crypto.subtle.sign("HMAC", imported, encoder.encode(`${resource}\n${expiry}`))
  const encoded = encodeURIComponent(btoa(String.fromCharCode(...new Uint8Array(signature))))
  return `SharedAccessSignature sr=${resource}&sig=${encoded}&se=${expiry}&skn=${encodeURIComponent(keyName)}`
}
