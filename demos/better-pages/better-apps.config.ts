import { memoryStorage } from "@better-apps/attachments"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { cloudflarePresence } from "@better-apps/presence-cloudflare"
import type { BetterAppsOptions } from "better-apps"
import { drizzle } from "drizzle-orm/sqlite-proxy"
import { createFeatures } from "./src/server/features.ts"
import { ownRooms } from "./src/text/rooms.ts"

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
    presence: cloudflarePresence(),
    rooms: ownRooms("/rooms"),
    spacesOf
  })
} satisfies BetterAppsOptions
