import { createHmac } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import type { RecordKey, Ticket } from "@better-apps/collaboration"
import { roomHost, serverDocuments } from "@better-apps/collaboration/server"
import { z } from "zod"
import { roomRules } from "../roomRules"
import { pageRules } from "../server/features"
import { appUrl } from "../server/url"
import { env } from "./environment.server"

// During a rolling release, the replacement can accept HTTP while the previous
// room server still owns the database. Wait for the local listener within the
// request deadline. A refused connection has not delivered a request.
async function request(url: string, init: RequestInit) {
  for (;;) {
    try {
      return await fetch(url, init)
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined
      if (!init.signal || !(cause instanceof Error) || !("code" in cause) || cause.code !== "ECONNREFUSED") {
        throw error
      }
      await delay(200, undefined, { signal: init.signal })
    }
  }
}
const options = {
  request,
  origin: "http://127.0.0.1:8091",
  secret: createHmac("sha256", env.BETTER_AUTH_SECRET).update("better-apps/collaboration").digest("hex"),
  deployment: "better-pages"
}
export const rooms = roomHost({ ...options, socketOrigin: appUrl.origin })
const local = roomHost(options)
const admission = { actor: "service:pages", tab: crypto.randomUUID(), edit: false, hidden: true }
export async function readPage(ref: RecordKey) {
  const doc = serverDocuments({
    fields: roomRules.page.sharedFields,
    admit: async () => local.issue(ref, await local.guard(ref), pageRules, admission)
  })
  return (await doc.read()).bytes
}
const roster = z.object({
  type: z.literal("roster"),
  complete: z.boolean().optional(),
  members: z.array(z.object({ person: z.string(), state: z.object({ metadata: z.unknown() }) }))
})
export async function readPeople(ref: RecordKey) {
  const ticket = await local.issue(ref, await local.guard(ref), { ...roomRules.space, shareUserIds: true }, admission)
  return readRoster(ticket)
}
function readRoster(ticket: Ticket) {
  return new Promise<z.infer<typeof roster>["members"]>((resolve, reject) => {
    const socket = new WebSocket(ticket.url, ["better-apps-collaboration", "ticket." + ticket.ticket])
    const list: z.infer<typeof roster>["members"] = []
    const timer = setTimeout(() => socket.close(), 3000)
    socket.onmessage = ({ data }) => {
      if (typeof data !== "string") {
        return
      }
      const parsed = roster.safeParse(JSON.parse(data))
      if (!parsed.success) {
        return
      }
      list.push(...parsed.data.members)
      if (parsed.data.complete) {
        resolve(list)
        socket.close()
      }
    }
    socket.onclose = () => {
      clearTimeout(timer)
      reject(new Error("Couldn’t read the space participants."))
    }
  })
}
