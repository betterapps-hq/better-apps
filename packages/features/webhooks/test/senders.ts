// What services send, signed with Node's own crypto, so nothing here shares code with what checks it.
import { createHmac } from "node:crypto"

type Sent = { body: string; headers: Record<string, string> }
type Given = { secret?: string; body?: string; at?: number }

const seconds = (at: number) => String(Math.floor(at / 1000))
const hmac = (secret: string | Buffer, content: string, encoding: "hex" | "base64") =>
  createHmac("sha256", secret).update(content).digest(encoding)

export const stripeSecret = "whsec_of_stripe"
export const githubSecret = "It's a Secret to Everybody"
export const shopifySecret = "shpss_of_shopify"
/** The one in Standard Webhooks' own example. */
export const standardSecret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"

export const stripeEvent = (id: string, type = "invoice.paid", data: unknown = { object: { amount: 120 } }): string =>
  JSON.stringify({ id, type, data })

export function fromStripe({ secret = stripeSecret, body = stripeEvent("evt_1"), at = Date.now() }: Given = {}): Sent {
  const time = seconds(at)
  return { body, headers: { "stripe-signature": `t=${time},v1=${hmac(secret, `${time}.${body}`, "hex")},v0=old` } }
}

export function fromGithub({
  secret = githubSecret,
  body = '{"action":"opened","issue":{"number":1}}',
  id = "72d3162e",
  event = "issues"
}: Given & { id?: string; event?: string } = {}): Sent {
  return {
    body,
    headers: {
      "x-hub-signature-256": `sha256=${hmac(secret, body, "hex")}`,
      "x-github-delivery": id,
      "x-github-event": event
    }
  }
}

export function fromShopify({
  secret = shopifySecret,
  body = '{"id":820982911946154508}',
  id = "b54557e4",
  type = "orders/create"
}: Given & { id?: string; type?: string } = {}): Sent {
  return {
    body,
    headers: {
      "x-shopify-hmac-sha256": hmac(secret, body, "base64"),
      "x-shopify-webhook-id": id,
      "x-shopify-topic": type,
      "x-shopify-shop-domain": "acme.myshopify.com"
    }
  }
}

export function fromStandard({
  secret = standardSecret,
  body = '{"type":"user.created","data":{"id":"user_1"}}',
  id = "msg_1",
  at = Date.now(),
  prefix = "webhook"
}: Given & { id?: string; prefix?: "webhook" | "svix" } = {}): Sent {
  const time = seconds(at)
  const signature = hmac(Buffer.from(secret.replace("whsec_", ""), "base64"), `${id}.${time}.${body}`, "base64")
  return {
    body,
    headers: {
      [`${prefix}-id`]: id,
      [`${prefix}-timestamp`]: time,
      [`${prefix}-signature`]: `v1,${signature}`
    }
  }
}
