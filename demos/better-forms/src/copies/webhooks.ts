import { useBetterApps } from "@better-apps/react"
import { createWebhooksClient, type ShownDelivery, type ShownDestination } from "@better-apps/webhooks/client"
import { createWebhooksRepository } from "@better-apps/webhooks/react"
import type { BetterAppsClient } from "better-apps/client"
import type { App } from "../appTypes"
import { everyForm } from "./webhookSettings"

export const { useWebhookDestinations, useWebhookDestination, useWebhookDeliveries, useWebhookDelivery } =
  createWebhooksRepository<App>().views

/** Another app that gets copies of answers. */
export type CopyApp = ShownDestination<App>

/** One copy on its way to an app, or there already. */
export type Copy = ShownDelivery<App>

export const useWebhooksClient = () => createWebhooksClient(useBetterApps<BetterAppsClient<App>>())

/** The apps that get copies of a form's answers, also those that get every form's. */
export const appsOfForm = (formId: string) => ({ metadata: { form: [formId, everyForm] } })

/** Whether an app gets the answers to every form of the organization. */
export const isForAllForms = ({ metadata }: Pick<CopyApp, "metadata">): boolean => metadata?.form === everyForm

/** What the team calls an app. One that was added without a name goes by where it is. */
export const nameOf = (app: CopyApp): string => app.description || whereIs(app)

/** Where an app is, in short. */
export const whereIs = ({ url }: Pick<CopyApp, "url">): string =>
  url === null ? "Cloudflare queue" : new URL(url).host
