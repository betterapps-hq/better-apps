import { drizzleAdapter } from "@better-apps/database-drizzle"
import { betterAuthIdentity } from "@better-apps/identity-better-auth"
import { cloudflarePresence } from "@better-apps/presence-cloudflare"
import { r2Storage } from "@better-apps/storage-r2"
import { createStartBindings } from "@better-apps/tanstack-start"
import { createBetterApps } from "better-apps"
import { waitUntil } from "void"
import { db } from "void/db"
import { env } from "void/env"
import { storage } from "void/storage"
import { spacesOf } from "../pages/pages.server"
import { ownRooms } from "../text/rooms"
import { roomPath } from "../text/textFeature"
import { auth, localSecret } from "./auth.server"
import { createFeatures, createSubjects } from "./features"
import { appUrl } from "./url"

/** Who requests act for: whoever is signed in with Better Auth, guests too, in the space they have open. */
export const identity = betterAuthIdentity(auth)

/** The rooms that keep the pages' text. */
export const rooms = ownRooms(roomPath)

/** The app's features on its D1 database. */
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  subjects: createSubjects({ spacesOf }),
  features: createFeatures({
    url: appUrl,
    storage: r2Storage({ bucket: storage }),
    secret: env.ATTACHMENTS_SECRET ?? localSecret("attachments"),
    presence: cloudflarePresence(),
    rooms,
    spacesOf
  })
})

export const { api, handlers, client } = createStartBindings(app, { waitUntil: () => waitUntil })
