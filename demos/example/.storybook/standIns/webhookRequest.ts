import type { SendWebhook } from "@better-apps/webhooks"
import { answerAmazon } from "../../test/amazon"
import { answerAzure } from "../../test/azure"

/** A Cloudflare account that takes no token. */
export const closedAccountId = "0".repeat(32)

/** Answers for the systems that webhooks go to, since a story reaches nobody. Those under `down.example.com` fail. */
export const sendWebhook: SendWebhook = async ({ url, headers, body }) => {
  if (url.includes(closedAccountId)) {
    return { statusCode: 401, body: "Authentication error", retryAfter: null }
  }
  const isDown = new URL(url).hostname === "down.example.com"
  return (
    answerAmazon({ url, body }) ??
    answerAzure({ url, headers }) ??
    (isDown
      ? { statusCode: 503, body: "Down for maintenance", retryAfter: null }
      : { statusCode: 200, body: "ok", retryAfter: null })
  )
}
