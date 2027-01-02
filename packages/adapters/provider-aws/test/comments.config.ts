import { comments } from "@better-apps/comments"
import { aws } from "@better-apps/provider-aws"
import { createBetterApps } from "better-apps"

export const app = createBetterApps({
  name: "better-invoices",
  provider: aws({ region: "ap-southeast-2" }),
  identity: { getActor: async () => null, getActorsFor: async () => [] },
  subjects: { invoice: { getOrgId: () => null, canView: ({ actor }) => actor.userId === "local-user" } },
  features: [comments({ subjects: { invoice: { canComment: ({ actor }) => actor.userId === "local-user" } } })]
})
