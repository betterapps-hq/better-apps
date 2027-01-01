import { createHmac, timingSafeEqual } from "node:crypto"
import type { PresenceAdapter } from "@better-apps/presence"
import { subprotocol, ticketPrefix } from "@better-apps/presence/room"
import { sharedRooms, callbackBody, type RoomTransaction } from "@better-apps/provider-node"

type Hub = {
  url: (user: string) => Promise<string>
  send: (id: string, message: string) => Promise<void>
  close: (id: string) => Promise<void>
}

/** Accept only Web PubSub CloudEvents from the configured hub. The upstream signature covers the connection ID. */
function signed(headers: Headers, connection: string, secret: string) {
  const digest = createHmac("sha256", secret).update(connection).digest()
  return headers
    .get("ce-signature")
    ?.split(",")
    .some((value) => {
      const match = /^sha256=([0-9a-f]{64})$/i.exec(value.trim())
      return match && timingSafeEqual(digest, Buffer.from(match[1], "hex"))
    })
}

export function webPubSubRooms(host: string, secret: string, hub: Hub, transaction: RoomTransaction) {
  let handle: ((request: Request) => Promise<Response>) | undefined
  const adapter: PresenceAdapter = {
    createRooms({ subjects }) {
      const { rooms, open, receive } = sharedRooms({ subjects }, transaction, hub)
      handle = async (request) => {
        const h = request.headers
        if (request.method === "OPTIONS" && h.get("webhook-request-origin") === host) {
          return new Response(null, { status: 200, headers: { "WebHook-Allowed-Origin": host } })
        }
        const id = h.get("ce-connectionid")
        const key = h.get("ce-userid")
        const type = h.get("ce-type")
        const denied = () => new Response(null, { status: 403 })
        if (
          request.method !== "POST" ||
          !id ||
          !key ||
          !/^[a-f0-9]{64}$/.test(key) ||
          h.get("ce-hub") !== "presence" ||
          !signed(h, id, secret)
        ) {
          return denied()
        }
        if (type === "azure.webpubsub.sys.connect") {
          const data = await callbackBody(request, 65536)
          if (data === null) {
            return new Response(null, { status: 413 })
          }
          let payload: unknown
          try {
            payload = JSON.parse(data)
          } catch {
            return new Response(null, { status: 400 })
          }
          if (
            !payload ||
            typeof payload !== "object" ||
            !("subprotocols" in payload) ||
            !Array.isArray(payload.subprotocols) ||
            !payload.subprotocols.includes(subprotocol)
          ) {
            return denied()
          }
          const token: unknown = payload.subprotocols.find(
            (p: unknown) => typeof p === "string" && p.startsWith(ticketPrefix)
          )
          if (typeof token !== "string") {
            return denied()
          }

          return (await open(key, id, token.slice(ticketPrefix.length), true))
            ? Response.json({ subprotocol })
            : denied()
        }
        if (
          type !== "azure.webpubsub.user.message" &&
          type !== "azure.webpubsub.sys.connected" &&
          type !== "azure.webpubsub.sys.disconnected"
        ) {
          return denied()
        }
        const body = type === "azure.webpubsub.user.message" ? await callbackBody(request, 10240) : ""
        if (body === null) {
          return new Response(null, { status: 413 })
        }

        const kinds = {
          "azure.webpubsub.sys.connected": "connected",
          "azure.webpubsub.sys.disconnected": "disconnected",
          "azure.webpubsub.user.message": "message"
        } as const
        await receive(key, id, kinds[type], body)
        return new Response(null, { status: 204 })
      }
      return {
        ...rooms,
        async join(ref, arrival) {
          const answer = await rooms.join(ref, arrival)
          return "refused" in answer ? answer : { ...answer, url: await hub.url(answer.room) }
        }
      }
    }
  }
  return {
    adapter,
    handle: (request: Request) => handle?.(request) ?? Promise.resolve(new Response(null, { status: 404 }))
  }
}
