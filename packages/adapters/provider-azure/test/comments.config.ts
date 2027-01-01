import { comments } from "@better-apps/comments"
import { azure } from "@better-apps/provider-azure"
import { createBetterApps } from "better-apps"

export const app = createBetterApps({
  name: "better-invoices",
  provider: azure({ region: "australiaeast" }),
  identity: { getActor: async () => null, getActorsFor: async () => [] },
  subjects: { invoice: { getOrgId: () => null, canView: ({ actor }) => actor.userId === "local-user" } },
  features: [comments({ subjects: { invoice: { canComment: ({ actor }) => actor.userId === "local-user" } } })]
})
