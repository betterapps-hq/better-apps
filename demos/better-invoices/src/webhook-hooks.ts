import { useBetterApps } from "@better-apps/react"
import { createWebhooksClient } from "@better-apps/webhooks/client"
import { createWebhooksRepository } from "@better-apps/webhooks/react"
import type { BetterAppsClient } from "better-apps/client"
import { useEffect } from "react"
import type { App } from "./app-types"

/** The webhooks' hooks, with the names of the app's own events, and of the systems that organizations can connect. */
export const {
  useWebhookDestinations,
  useWebhookDestination,
  useWebhookDeliveries,
  useWebhookDelivery,
  useWebhookEventTypes,
  useWebhookQueueTypes,
  useWebhookConnections,
  useWebhookConnection,
  useReceivedEvents,
  useReceivedEvent
} = createWebhooksRepository<App>().views

/** Loads what's on the page again every 10 seconds while someone looks at it, so what's new shows up by itself. */
export function useLiveWebhooks(): void {
  const client = useBetterApps<BetterAppsClient<App>>()
  useEffect(() => {
    const webhooks = createWebhooksClient(client)
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        webhooks.refresh()
      }
    }, 10_000)
    return () => clearInterval(timer)
  }, [client])
}
