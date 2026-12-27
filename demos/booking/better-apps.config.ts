import { memoryStorage } from "@better-apps/attachments"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { localHostnames } from "@better-apps/domains"
import type { BetterAppsOptions } from "better-apps"
import { drizzle } from "drizzle-orm/sqlite-proxy"
import { createFeatures } from "./src/server/features.ts"

// Generating the schema only reads the features' tables, so nothing here is asked for anything.
const { features } = createFeatures({
  url: new URL("http://booking.localhost"),
  zone: "booking.localhost",
  hostnames: localHostnames(),
  readDomains: async () => [],
  storage: memoryStorage(),
  secret: "only-for-generating-the-schema-0000",
  records: {
    orgOf: async () => null,
    canManage: async () => false,
    isGuest: async () => false,
    urlOf: async () => ""
  },
  readApi: async () => Promise.reject(new Error("There’s no app yet.")),
  readRooms: async () => Promise.reject(new Error("There’s no app yet.")),
  freeSlug: async (_orgId, title) => title,
  sendEmail: async () => undefined
})

export default {
  database: drizzleAdapter(
    drizzle(async () => ({ rows: [] })),
    { provider: "sqlite" }
  ),
  features
} satisfies BetterAppsOptions
