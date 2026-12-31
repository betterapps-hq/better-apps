// An organization's Stripe account, which says when a payment comes in and signs that like Stripe does.

interface Payment {
  /** The number of the invoice it's for, or nothing for one that doesn't say. */
  invoice?: string
  /** In cents. */
  amount: number
  currency?: string
  id?: string
}

/** The secret that Stripe shows for the address it sends to. */
export const stripeSecret = "whsec_of_the_studio"

/** What Stripe sends for a payment, with its signature. */
export async function payment({ invoice, amount, currency = "usd", id = "evt_1" }: Payment, secret = stripeSecret) {
  const body = JSON.stringify({
    id,
    object: "event",
    type: "payment_intent.succeeded",
    data: { object: { object: "payment_intent", amount_received: amount, currency, metadata: { invoice } } }
  })
  const seconds = Math.floor(Date.now() / 1000)
  const encoder = new TextEncoder()
  const algorithm = { name: "HMAC", hash: "SHA-256" }
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, ["sign"])
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${seconds}.${body}`)))
  return {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${seconds},v1=${[...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`
    }
  }
}
