// The webhooks feature, with the other app of `test/receiver.ts` in place of the internet.
import { webhooks as real, type WebhooksOptions } from "@better-apps/webhooks"
import { receive } from "../receiver"

export * from "@better-apps/webhooks"

export const webhooks = ((options: WebhooksOptions) => real({ ...options, send: receive })) as typeof real
