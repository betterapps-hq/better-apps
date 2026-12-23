import type { Arrival, RoomRef } from "@better-apps/presence/room"
import { env } from "cloudflare:workers"
import { defaultBinding, disconnect, join, list, namespaceIn, open } from "./namespace.js"
import { isSame, readSecret, secretLength } from "./secret.js"

/** Options for an app that only has rooms. */
export interface RoomsHandlerOptions {
  /** At least 32 characters, the same as the main app's `remotePresence`. A function runs for each request. */
  secret: string | undefined | (() => string | undefined)
  /** The Durable Object binding rooms are found through. `PRESENCE_ROOM` by default. */
  binding?: string | undefined
}

const answer = (status: number, message: string) => Response.json({ message }, { status })

async function isFromMainApp(request: Request, secret: string): Promise<boolean> {
  const given = /^Bearer (.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]
  return given !== undefined && (await isSame(given, secret))
}

/**
 * Answers every request of an app that only has rooms: the main app's server, which shows the secret, and pages, which
 * bring the ticket it gave them. Without a secret it refuses them all.
 */
export function roomsHandler({
  secret,
  binding = defaultBinding
}: RoomsHandlerOptions): (request: Request) => Promise<Response> {
  const run = async (name: string, request: Request): Promise<Response> => {
    const { room, arrival, userId } = await request.json<{ room: RoomRef; arrival: Arrival; userId: string | null }>()
    const rooms = namespaceIn(env, binding)
    if (name === "join") {
      return Response.json(await join(rooms, room, arrival))
    }
    if (name === "list") {
      return Response.json(await list(rooms, room))
    }
    await disconnect(rooms, room, userId)
    return Response.json(null)
  }

  return async (request) => {
    const shared = readSecret(secret)
    if (!shared) {
      return answer(503, `This rooms app needs a secret with at least ${secretLength} characters.`)
    }
    const [last = "", before] = new URL(request.url).pathname.split("/").reverse()
    if (request.method === "GET" && before === "rooms") {
      return request.headers.get("upgrade")?.toLowerCase() === "websocket"
        ? open(namespaceIn(env, binding), request, last)
        : answer(426, "This address takes WebSocket connections.")
    }
    if (request.method !== "POST" || !["join", "list", "disconnect"].includes(last)) {
      return answer(404, "This app only has presence rooms.")
    }
    if (!(await isFromMainApp(request, shared))) {
      return answer(401, "The secret doesn't match.")
    }
    try {
      return await run(last, request)
    } catch (error) {
      console.error(error)
      return answer(500, error instanceof Error ? error.message : "The room couldn't answer.")
    }
  }
}
