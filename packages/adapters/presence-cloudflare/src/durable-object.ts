import {
  createRoom,
  ping,
  resolveSubjects,
  subprotocol,
  ticketPrefix,
  type Arrival,
  type Person,
  type Refusal,
  type Room,
  type RoomHost,
  type RoomRef,
  type RoomSubjects
} from "@better-apps/presence/room"
import { DurableObject } from "cloudflare:workers"

/** Options for the room class. */
export interface PresenceRoomOptions {
  /** The room's rules for each record type: `metadata`, `sends`, `awayAfter`, `maxConnections` and `maxRate`. */
  subjects: RoomSubjects
}

/** One record's room. Only the adapter calls it. */
export interface PresenceRoom extends DurableObject {
  fetch(request: Request): Promise<Response>
  join(room: RoomRef, arrival: Arrival): { ticket: string } | { refused: Refusal }
  list(): Person[]
  disconnect(userId: string | null): void
}

/** The class a Worker exports for its rooms. */
export type PresenceRoomClass = new (ctx: ConstructorParameters<typeof DurableObject>[0], env: never) => PresenceRoom

/** What a room needs from the Durable Object it runs in. */
function hostOf(ctx: DurableObjectState): RoomHost<WebSocket> {
  const { storage } = ctx
  return {
    sockets: () => ctx.getWebSockets().filter(({ readyState }) => readyState === WebSocket.OPEN),
    send: (socket, message) => socket.send(message),
    close: (socket, code, reason) => socket.close(code, reason),
    save: (socket, state) => socket.serializeAttachment(state),
    load: (socket) => socket.deserializeAttachment() as Uint8Array | null,
    lastPing: (socket) => ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? null,
    store: {
      entries: () => storage.kv.list(),
      put: (key, value) => storage.kv.put(key, value),
      remove: (key) => void storage.kv.delete(key)
    },
    clear: () => {
      void storage.deleteAlarm()
      void storage.deleteAll()
    },
    setAlarm: (at) => void storage.setAlarm(at),
    onError: (error) => console.error(error)
  }
}

/** The ticket a page offers as one of its subprotocols, which keeps it out of the address. */
function ticketOf(request: Request): string | null {
  const offered = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((name) => name.trim())
  const ticket = offered.find((name) => name.startsWith(ticketPrefix))
  return ticket && offered.includes(subprotocol) ? ticket.slice(ticketPrefix.length) : null
}

/**
 * Makes the Durable Object class that holds each record's room. Export it from the Worker and bind it. `subjects` takes
 * the same settings as `presence`, or only the room's own part of them.
 */
export function presenceRoom({ subjects }: PresenceRoomOptions): PresenceRoomClass {
  const rules = resolveSubjects(subjects)

  return class extends DurableObject implements PresenceRoom {
    readonly #room: Room<WebSocket>

    constructor(ctx: DurableObjectState, env: never) {
      super(ctx, env)
      // Answered without waking the room, so a quiet one sleeps with everyone still connected.
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ping.request, ping.response))
      this.#room = createRoom(hostOf(ctx), rules)
    }

    override async fetch(request: Request): Promise<Response> {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response(null, { status: 426 })
      }
      const ticket = ticketOf(request)
      const { 0: page, 1: socket } = new WebSocketPair()
      const isIn =
        ticket !== null &&
        this.#room.open(ticket, () => {
          this.ctx.acceptWebSocket(socket)
          return socket
        })
      if (!isIn) {
        return new Response(null, { status: 403 })
      }
      return new Response(null, { status: 101, webSocket: page, headers: { "sec-websocket-protocol": subprotocol } })
    }

    join(room: RoomRef, arrival: Arrival) {
      return this.#room.join(room, arrival)
    }

    list() {
      return this.#room.list()
    }

    disconnect(userId: string | null) {
      this.#room.disconnect(userId)
    }

    override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
      this.#room.message(socket, message)
    }

    override webSocketClose(socket: WebSocket) {
      this.#room.closed(socket)
      // Workers with an older compatibility date leave answering a close to the app.
      socket.close()
    }

    override webSocketError(socket: WebSocket) {
      this.#room.closed(socket)
    }

    override alarm() {
      this.#room.wake()
    }
  }
}
