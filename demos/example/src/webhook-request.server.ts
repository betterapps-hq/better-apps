import type { SendWebhook } from "@better-apps/webhooks"

/** What makes the requests to people's own systems. On Node that's webhooks itself, so there's nothing to give it. */
export const sendWebhook: SendWebhook | undefined = undefined
