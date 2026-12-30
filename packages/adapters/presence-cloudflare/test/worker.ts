// The Worker the tests run in Cloudflare's own runtime: an app that keeps its rooms in itself, and a rooms app, sharing
// one class.
import { presence } from "@better-apps/presence"
import { testIdentity } from "@better-apps/testing/identity"
import { createBetterApps, type DatabaseAdapter } from "better-apps"
import { cloudflarePresence } from "../src/index.js"
import { presenceRoom, roomsHandler } from "../src/room.js"
import { presenceSubjects, secret, subjects, users } from "./rules.js"

export const PresenceRoom = presenceRoom({ subjects: presenceSubjects })

const app = createBetterApps({
  // Presence has no tables, so nothing here asks for one.
  database: () => ({ id: "none", options: {} }) as unknown as DatabaseAdapter,
  identity: testIdentity(users),
  subjects,
  features: [presence({ adapter: cloudflarePresence(), subjects: presenceSubjects })]
})
const { api } = app
const rooms = roomsHandler({ secret })
const unprotected = roomsHandler({ secret: "short" })
const withoutSecret = roomsHandler({ secret: () => undefined })
const unbound = roomsHandler({ secret, binding: "MISSING" })

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const input = async () => request.json<Parameters<typeof api.presence.disconnect>[0]>()
    if (pathname.startsWith("/api/apps/")) {
      return app.handler(request)
    }
    // What the app's own server does, which no page can ask for.
    if (pathname === "/server/list") {
      return Response.json(await api.presence.list(await input()))
    }
    if (pathname === "/server/disconnect") {
      return Response.json((await api.presence.disconnect(await input())) ?? null)
    }
    if (pathname.startsWith("/unprotected/")) {
      return unprotected(request)
    }
    if (pathname.startsWith("/without-secret/")) {
      return withoutSecret(request)
    }
    return pathname.startsWith("/unbound/") ? unbound(request) : rooms(request)
  }
}
