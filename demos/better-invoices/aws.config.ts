import { aws } from "@better-apps/provider-aws"
import { createBetterApps } from "better-apps"
import { appEvents } from "./src/app-events.ts"
import { managedFeatures, subjects } from "./src/features.ts"

export const deployment = {
  name: "better-invoices",
  provider: aws({ region: "us-east-2", backupRetentionDays: 1, web: "tanstack-start" }),
  features: managedFeatures,
  subjects,
  events: appEvents
}

// Planning and SQL generation run without a live identity service.
export const app = createBetterApps({
  ...deployment,
  identity: { getActor: async () => null, getActorsFor: async () => [] }
})
