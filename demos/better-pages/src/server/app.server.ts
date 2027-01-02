import { roomHost, type RecordKey } from "@better-apps/collaboration"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { betterAuthIdentity } from "@better-apps/identity-better-auth"
import { r2Storage } from "@better-apps/storage-r2"
import { createStartBindings } from "@better-apps/tanstack-start"
import { createBetterApps } from "better-apps"
import { waitUntil } from "void"
import { db } from "void/db"
import { env } from "void/env"
import { storage } from "void/storage"
import { z } from "zod"
import { spacesOf } from "../pages/pages.server"
import { firstText } from "../text/firstText"
import { auth, localSecret } from "./auth.server"
import { createFeatures, createSubjects } from "./features"
import { dispatch } from "./roomBinding"
import { appUrl } from "./url"

/** Who requests act for: whoever is signed in with Better Auth, guests too, in the space they have open. */
export const identity = betterAuthIdentity(auth)

async function roomSecret(secret: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ])
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode("better-apps/collaboration"))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const rooms = roomHost({
  origin: appUrl.origin,
  deployment: "better-pages",
  secret: await roomSecret(env.BETTER_AUTH_SECRET ?? localSecret("better-auth")),
  request: async (url, init) => dispatch(new Request(url, { ...init, redirect: "manual" }))
})
async function read(ref: RecordKey, resource: string) {
  const response = await dispatch(new Request(appUrl.origin + (await rooms.path(ref)) + "/" + resource))
  if (!response.ok) {
    throw new Error("Couldn’t read this room.")
  }
  return response
}
export async function readPage(ref: RecordKey) {
  const bytes = new Uint8Array(await (await read(ref, "document")).arrayBuffer())
  return bytes.length ? bytes : firstText(ref.subjectId)
}
export async function readPeople(ref: RecordKey) {
  const response = await read(ref, "members")
  return z
    .array(z.object({ person: z.string(), state: z.object({ metadata: z.unknown() }) }))
    .parse(await response.json())
}

/** The app's features on its D1 database. */
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  subjects: createSubjects({ spacesOf }),
  features: createFeatures({
    url: appUrl,
    storage: r2Storage({ bucket: storage }),
    secret: env.ATTACHMENTS_SECRET ?? localSecret("attachments"),
    rooms,
    spacesOf
  })
})

export const { api, handlers, client } = createStartBindings(app, { waitUntil: () => waitUntil })
