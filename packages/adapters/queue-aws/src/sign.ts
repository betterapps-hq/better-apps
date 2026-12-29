// Signs requests to Amazon with Signature Version 4 in their headers, on Web Crypto. It has only what two calls need: a
// `POST` to the root of a host, without a query.
const encoder = new TextEncoder()

/** What a request to Amazon is signed with. */
export type AmazonCredentials = {
  accessKeyId: string
  secretAccessKey: string
  /** Only for credentials that end by themselves. */
  sessionToken?: string | undefined
}

type AmazonRequest = {
  service: "sts" | "sqs"
  region: string
  headers: Readonly<Record<string, string>>
  body: string
}

const toHex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")

const sha256 = async (text: string): Promise<string> =>
  toHex(await crypto.subtle.digest("SHA-256", encoder.encode(text)))

async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, text: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return crypto.subtle.sign("HMAC", imported, encoder.encode(text))
}

/** The headers of a request to a host, with those that sign it. Every header is signed, and so is the body. */
export async function signHeaders(
  { accessKeyId, secretAccessKey, sessionToken }: AmazonCredentials,
  { host, service, region, headers, body }: { host: string; service: string } & Omit<AmazonRequest, "service">
): Promise<Record<string, string>> {
  const time = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "")
  const scope = [time.slice(0, 8), region, service, "aws4_request"]
  const sent: Record<string, string> = {
    ...headers,
    "x-amz-date": time,
    ...(sessionToken && { "x-amz-security-token": sessionToken })
  }
  const signed = Object.entries({ ...sent, host }).sort(([a], [b]) => (a < b ? -1 : 1))
  const names = signed.map(([name]) => name).join(";")
  const lines = signed.map(([name, value]) => `${name}:${value}\n`).join("")
  const request = ["POST", "/", "", lines, names, await sha256(body)].join("\n")
  let key: ArrayBuffer | Uint8Array<ArrayBuffer> = encoder.encode(`AWS4${secretAccessKey}`)
  for (const part of scope) {
    key = await hmac(key, part)
  }
  const signature = await hmac(key, ["AWS4-HMAC-SHA256", time, scope.join("/"), await sha256(request)].join("\n"))
  const credential = `${accessKeyId}/${scope.join("/")}`
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${credential}, SignedHeaders=${names}, Signature=${toHex(signature)}`
  }
}

/** Makes a signed call to one of Amazon's services. */
export async function callAmazon(
  credentials: AmazonCredentials,
  { service, region, headers, body }: AmazonRequest,
  { fetch, signal }: { fetch: typeof globalThis.fetch; signal: AbortSignal }
): Promise<{ statusCode: number; text: string }> {
  const host = `${service}.${region}.amazonaws.com`
  const response = await fetch(`https://${host}/`, {
    method: "POST",
    headers: await signHeaders(credentials, { host, service, region, headers, body }),
    body,
    signal
  })
  return { statusCode: response.status, text: await response.text() }
}
