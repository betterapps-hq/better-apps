import { attachments } from "@better-apps/attachments"
import { collaboration } from "@better-apps/collaboration"
import { comments } from "@better-apps/comments"
import { domains } from "@better-apps/domains"
import { cloudflare } from "@better-apps/provider-cloudflare"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps } from "better-apps"

// Public requests stay anonymous. Only a trusted local caller can supply the test actor.
export const app = createBetterApps({
  name: "better-invoices",
  provider: cloudflare(),
  identity: { getActor: async () => null, getActorsFor: async () => [] },
  subjects: { invoice: { getOrgId: () => null, canView: ({ actor }) => actor.userId === "local-user" } },
  features: [
    comments({ subjects: { invoice: { canComment: ({ actor }) => actor.userId === "local-user" } } }),
    attachments({ subjects: { invoice: {} } }),
    domains({ custom: true }),
    collaboration({ subjects: { invoice: { presence: true } } }),
    webhooks()
  ]
})
