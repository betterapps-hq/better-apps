import { roomHost, type RecordKey } from "@better-apps/collaboration"
import { env } from "void/env"
import { z } from "zod"
import { firstText } from "../text/firstText"
import { localSecret } from "./auth.server"
import { dispatch } from "./roomBinding"
import { appUrl } from "./url"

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
