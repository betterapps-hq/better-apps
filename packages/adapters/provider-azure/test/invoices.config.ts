import { attachments } from "@better-apps/attachments"
import { collaboration } from "@better-apps/collaboration"
import { comments } from "@better-apps/comments"
import { domains } from "@better-apps/domains"
import { azure } from "@better-apps/provider-azure"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps } from "better-apps"

// Public requests stay anonymous. Only a trusted local caller can supply the test actor.
export const app = createBetterApps({
  name: "better-invoices",
  provider: azure({ region: "australiaeast" }),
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
