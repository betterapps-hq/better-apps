import { createWebhookHooks } from "@better-apps/webhooks/react"
import type { App } from "./app-types"

/** The webhooks' hooks, with the names of the app's own events. */
export const {
  useWebhookDestinations,
  useWebhookDestination,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes
} = createWebhookHooks<App>()
