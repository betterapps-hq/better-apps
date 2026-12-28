// The kinds of source that come with webhooks. `docs/receiving.md` has what each sender signs, and where its id and type
// are.
import { defineSource } from "./defineSource.js"
import { SourceError } from "./errors.js"
import { hasSigned, readSecret } from "./signature.js"
import { isRecent, isSigned, readJson } from "./sourceChecks.js"

/** A part of a signature that has to be there. */
function required(value: string | null | undefined): string {
  if (!value) {
    throw new SourceError("MISSING_HEADERS")
  }
  return value
}

/** Stripe, with events as "Snapshot". */
export const stripe = defineSource("stripe", async ({ headers, body, secrets, now }) => {
  const parts = required(headers.get("stripe-signature"))
    .split(",")
    .map((part) => part.trim().split("="))
  const seconds = required(parts.find(([name]) => name === "t")?.[1])
  if (!isRecent({ seconds, now })) {
    throw new SourceError("TOO_OLD")
  }
  const signature = parts.filter(([name]) => name === "v1").map(([, value = ""]) => value)
  if (!(await isSigned({ secrets, content: [seconds, ".", body], signature, encoding: "hex" }))) {
    throw new SourceError("WRONG_SIGNATURE")
  }
  const payload = readJson(body)
  return { id: payload.id, type: payload.type, payload }
})

const formStart = "payload="

/**
 * GitHub sends JSON, or a form with the JSON in it. Its content type isn't signed, so the body says which it is: JSON
 * never starts like a form.
 */
function readGithubBody(body: Uint8Array): Record<string, unknown> {
  const text = new TextDecoder().decode(body)
  return text.startsWith(formStart) ? readJson(new URLSearchParams(text).get("payload") ?? "") : readJson(body)
}

/** GitHub. A type has the action in it when there is one, such as `issues.opened`. */
export const github = defineSource(
  "github",
  async ({ headers, body, secrets }) => {
    const [algorithm, signature = ""] = required(headers.get("x-hub-signature-256")).split("=")
    if (algorithm !== "sha256" || !(await isSigned({ secrets, content: body, signature, encoding: "hex" }))) {
      throw new SourceError("WRONG_SIGNATURE")
    }
    const payload = readGithubBody(body)
    const event = headers.get("x-github-event")
    const { action } = payload
    return {
      id: headers.get("x-github-delivery"),
      type: event && typeof action === "string" ? `${event}.${action}` : event,
      payload
    }
  },
  { secretFrom: "app" }
)

const shopHeader = "x-shopify-shop-domain"

/** Shopify, with types such as `orders/create`. It keeps the header with the name of the shop, which isn't signed. */
export const shopify = defineSource("shopify", async ({ headers, body, secrets }) => {
  const signature = required(headers.get("x-shopify-hmac-sha256"))
  if (!(await isSigned({ secrets, content: body, signature, encoding: "base64" }))) {
    throw new SourceError("WRONG_SIGNATURE")
  }
  const shop = headers.get(shopHeader)
  return {
    id: headers.get("x-shopify-webhook-id"),
    type: headers.get("x-shopify-topic"),
    payload: readJson(body),
    ...(shop !== null && { headers: { [shopHeader]: shop } })
  }
})

/** The shortest secret to take, in bytes. Some senders make shorter ones than Standard Webhooks allows. */
const shortestSecret = 16

/** Everyone who follows Standard Webhooks or sends with Svix, as Clerk does, and other apps with Better Apps. */
export const standardWebhooks = defineSource(
  "standardWebhooks",
  async ({ headers, body, secrets, now }) => {
    const read = (name: string) => required(headers.get(`webhook-${name}`) ?? headers.get(`svix-${name}`))
    const id = read("id")
    const timestamp = read("timestamp")
    const signature = read("signature")
    if (!isRecent({ seconds: timestamp, now })) {
      throw new SourceError("TOO_OLD")
    }
    const keys = secrets.flatMap((secret) => readSecret(secret, shortestSecret) ?? [])
    if (!(await hasSigned(keys, { id, timestamp, body }, signature))) {
      throw new SourceError("WRONG_SIGNATURE")
    }
    const payload = readJson(body)
    return { id, type: payload.type, payload }
  },
  { isSecret: (secret) => readSecret(secret, shortestSecret) !== null }
)
