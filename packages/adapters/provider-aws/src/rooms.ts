import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import type { PresenceAdapter } from "@better-apps/presence"
import { sharedRooms, callbackBody, type RoomTransaction } from "@better-apps/provider-node"
import type { events } from "./events.js"

const endpoint = "/_better-apps/presence"
const denied = () => new Response(null, { status: 403 })

/** A connection gets a private subscription and a separate, unguessable capability for commands.
 * No browser can publish directly into another connection's channel. */
export function appSyncRooms(
  origin: string,
  secret: string,
  api: ReturnType<typeof events>,
  transaction: RoomTransaction
) {
  function proof(room: string, ticket: string) {
    return createHmac("sha256", secret)
      .update("presence/" + room + "/" + ticket)
      .digest()
  }
  function channel(ticket: string) {
    return createHash("sha256").update(ticket).digest("hex")
  }
  let active: ReturnType<typeof sharedRooms> | undefined
  const adapter: PresenceAdapter = {
    createRooms(options) {
      const { rooms } = (active = sharedRooms(options, transaction, {
        send: api.publish,
        close: (id) => api.publish(id)
      }))
      return {
        ...rooms,
        async join(ref, arrival) {
          const answer = await rooms.join(ref, arrival)
          if ("refused" in answer) {
            return answer
          }
          const { ticket, room } = answer
          const grant = await api.grant(channel(ticket))
          const token = room + ticket + proof(room, ticket).toString("hex")
          return {
            room,
            url: origin + endpoint,
            ticket: "appsync." + Buffer.from(JSON.stringify({ ...grant, token })).toString("base64url")
          }
        }
      }
    }
  }
  return {
    adapter,
    async handle(request: Request) {
      if (!active || request.method !== "POST" || request.headers.get("content-type") !== "application/json") {
        return denied()
      }
      const text = await callbackBody(request, 16384)
      if (text === null) {
        return new Response(null, { status: 413 })
      }
      const data = tryParse(text)
      if (!data || typeof data.token !== "string" || !/^[a-f0-9]{192}$/.test(data.token)) {
        return denied()
      }
      const room = data.token.slice(0, 64)
      const ticket = data.token.slice(64, 128)
      if (!timingSafeEqual(proof(room, ticket), Buffer.from(data.token.slice(128), "hex"))) {
        return denied()
      }
      const id = channel(ticket)
      switch (data.type) {
        case "open":
          if (!(await active.open(room, id, ticket, false))) {
            return denied()
          }
          break
        case "message":
          if (typeof data.message !== "string" || Buffer.byteLength(data.message) > 10240) {
            return denied()
          }
          await active.receive(room, id, "message", data.message)
          break
        case "close":
          await active.receive(room, id, "disconnected")
          break
        default:
          return denied()
      }
      return new Response(null, { status: 204 })
    }
  }
}
function tryParse(text: string): { token?: unknown; type?: unknown; message?: unknown } | undefined {
  try {
    return JSON.parse(text)
  } catch {
    return
  }
}
