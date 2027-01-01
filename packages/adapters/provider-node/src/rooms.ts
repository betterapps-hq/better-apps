import { createHash } from "node:crypto"
import type { PresenceAdapter } from "@better-apps/presence"
import { createRoom, roomName, resolveSubjects, ping, type Room, type RoomRef } from "@better-apps/presence/room"

type Socket = {
  id: string
  bytes: string
  heard: number
  budget: number
  rate: number
  at: number
  pending: string[] | null
}
type Snapshot = { entries: [string, unknown][]; sockets: Socket[] }
type Delivery = { id: string; message?: string }
export type RoomTransaction = <T>(
  key: string,
  change: (snapshot: Snapshot) => T,
  deliver: (answer: T) => Promise<void>
) => Promise<T>
type Hub = {
  send: (id: string, message: string) => Promise<void>
  close: (id: string) => Promise<void>
}

/** Bound input even when the callback has no Content-Length. Returning early cancels the reader. */
export async function callbackBody(request: Request, limit: number) {
  if (!request.body) {
    return ""
  }
  const decoder = new TextDecoder()
  let body = ""
  let size = 0
  for await (const chunk of request.body) {
    size += chunk.byteLength
    if (size > limit) {
      return null
    }
    body += decoder.decode(chunk, { stream: true })
  }
  return body + decoder.decode()
}

function keyOf(ref: RoomRef) {
  return createHash("sha256").update(roomName(ref)).digest("hex")
}

export function sharedRooms(
  { subjects }: Parameters<PresenceAdapter["createRooms"]>[0],
  transaction: RoomTransaction,
  hub: Hub
) {
  const rules = resolveSubjects(subjects)
  async function run<T>(
    key: string,
    action: (room: Room<Socket>, sockets: Map<string, Socket>, messages: Delivery[]) => T
  ) {
    const messages: Delivery[] = []
    return transaction(
      key,
      (snapshot) => {
        const sockets = new Map(snapshot.sockets.map((socket) => [socket.id, socket]))
        const entries = new Map(snapshot.entries)
        const room = createRoom<Socket>(
          {
            store: {
              entries: () => entries.entries(),
              put: (key, value) => entries.set(key, value),
              remove: (key) => entries.delete(key)
            },
            clear: () => entries.clear(),
            sockets: () => sockets.values(),
            load: (socket) => Buffer.from(socket.bytes, "base64"),
            save: (socket, data) => {
              socket.bytes = Buffer.from(data).toString("base64")
            },
            lastPing: (socket) => socket.heard,
            send(socket, message) {
              if (socket.pending) {
                socket.pending.push(message)
              } else {
                messages.push({ id: socket.id, message })
              }
            },
            close(socket) {
              sockets.delete(socket.id)
              messages.push({ id: socket.id })
            },
            // Each event (including a heartbeat) sweeps expired connections. Inactive snapshots expire in Redis.
            setAlarm: () => undefined,
            onError: () => {
              console.error("Presence could not apply the room rules.")
            }
          },
          rules
        )
        const answer = action(room, sockets, messages)
        const ref = entries.get("ref")
        if (ref && typeof ref === "object" && "subjectType" in ref && typeof ref.subjectType === "string") {
          const rate = rules.get(ref.subjectType)?.maxRate
          if (rate) {
            for (const socket of sockets.values()) {
              socket.rate = Math.max(1, Math.min(rate.page, Math.floor(rate.room / sockets.size)))
            }
          }
        }
        room.wake()
        snapshot.entries = [...entries]
        snapshot.sockets = [...sockets.values()]
        return answer
      },
      async () => {
        for (const { id, message } of messages) {
          if (message === undefined) {
            await hub.close(id)
          } else {
            await hub.send(id, message)
          }
        }
      }
    )
  }

  const rooms: ReturnType<PresenceAdapter["createRooms"]> = {
    async join(ref, arrival) {
      const key = keyOf(ref)
      const answer = await run(key, (room) => room.join(ref, arrival))
      if ("refused" in answer) {
        return answer
      }
      return { ...answer, room: key }
    },
    list: (ref) => run(keyOf(ref), (room) => room.list()),
    disconnect: (ref, { userId }) => run(keyOf(ref), (room) => room.disconnect(userId))
  }
  return {
    rooms,
    open(key: string, id: string, ticket: string, pending: boolean) {
      return run(
        key,
        (room, sockets) =>
          !sockets.has(id) &&
          room.open(ticket, () => {
            const socket: Socket = {
              id,
              bytes: "",
              heard: Date.now(),
              at: Date.now(),
              budget: 0,
              rate: 60,
              pending: pending ? [] : null
            }
            sockets.set(id, socket)
            return socket
          })
      )
    },
    receive(key: string, id: string, type: "connected" | "disconnected" | "message", body = "") {
      return run(key, (room, sockets, queue) => {
        const socket = sockets.get(id)
        if (!socket) {
          if (type !== "disconnected") {
            queue.push({ id })
          }
          return
        }
        if (type === "disconnected") {
          sockets.delete(id)
          room.closed(socket)
          return
        }
        if (socket.pending) {
          for (const message of socket.pending) {
            queue.push({ id, message })
          }
          socket.pending = null
        }
        if (type === "message") {
          const now = Date.now()
          socket.heard = now
          if (body === ping.request) {
            queue.push({ id, message: ping.response })
            return
          }
          if (now - socket.at >= 1000) {
            socket.at = now
            socket.budget = 0
          }
          if (++socket.budget <= socket.rate) {
            room.message(socket, body)
          }
        }
      })
    }
  }
}
