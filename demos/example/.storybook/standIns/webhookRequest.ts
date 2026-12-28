import type { SendWebhook } from "@better-apps/webhooks"

/** Answers for the systems that webhooks go to, since a story reaches nobody. Those under `down.example.com` fail. */
export const sendWebhook: SendWebhook = async ({ url }) => {
  const isDown = new URL(url).hostname === "down.example.com"
  return isDown
    ? { statusCode: 503, body: "Down for maintenance", retryAfter: null }
    : { statusCode: 200, body: "ok", retryAfter: null }
}
