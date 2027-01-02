import { memoryStorage } from "@better-apps/attachments"
import { roomHost } from "@better-apps/collaboration"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import type { BetterAppsOptions } from "better-apps"
import { drizzle } from "drizzle-orm/sqlite-proxy"
import { createFeatures } from "./src/server/features.ts"

// Generating the schema only reads the features' tables, so nothing here is asked for anything.
const spacesOf = async (pageIds: readonly string[]) => pageIds.map(() => null)

export default {
  database: drizzleAdapter(
    drizzle(async () => ({ rows: [] })),
    { provider: "sqlite" }
  ),
  features: createFeatures({
    url: new URL("http://pages.localhost"),
    storage: memoryStorage(),
    secret: "only-for-generating-the-schema-0000",
    rooms: roomHost({
      origin: "https://pages.example",
      secret: "only-for-generating-the-schema-0000",
      deployment: "better-pages"
    }),
    spacesOf
  })
} satisfies BetterAppsOptions
