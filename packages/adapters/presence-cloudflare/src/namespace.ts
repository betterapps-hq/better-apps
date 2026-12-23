// The Durable Objects behind the rooms, through the app's own binding to them.
import {
  roomName,
  type Arrival,
  type JoinAnswer,
  type Person,
  type Refusal,
  type RoomRef
} from "@better-apps/presence/room"

/** What the `PresenceRoom` class answers over RPC. */
export interface RoomCalls {
  join(room: RoomRef, arrival: Arrival): Promise<{ ticket: string } | { refused: Refusal }>
  list(): Promise<Person[]>
  disconnect(userId: string | null): Promise<void>
}

/** The parts of a Durable Object namespace rooms are found with. */
export interface RoomNamespace {
  idFromName(name: string): { toString(): string }
  idFromString(id: string): { toString(): string }
  get(id: unknown): RoomCalls & { fetch(request: Request): Promise<Response> }
}

/** The binding rooms are found through, unless the app names another. */
export const defaultBinding = "PRESENCE_ROOM"

/** Finds the binding in a Worker's environment. */
export function namespaceIn(env: unknown, binding: string): RoomNamespace {
  const namespace = (env as Record<string, unknown>)[binding] as Partial<RoomNamespace> | undefined
  if (typeof namespace?.idFromName !== "function") {
    throw new Error(`Presence needs a Durable Object binding named "${binding}" for its rooms, and this app has none.`)
  }
  return namespace as RoomNamespace
}

/** Tells a record's room who's coming. */
export async function join(namespace: RoomNamespace, room: RoomRef, arrival: Arrival): Promise<JoinAnswer> {
  const id = namespace.idFromName(roomName(room))
  const answer = await namespace.get(id).join(room, arrival)
  return "refused" in answer ? { refused: answer.refused } : { ticket: answer.ticket, room: id.toString() }
}

export async function list(namespace: RoomNamespace, room: RoomRef): Promise<Person[]> {
  return namespace.get(namespace.idFromName(roomName(room))).list()
}

export async function disconnect(namespace: RoomNamespace, room: RoomRef, userId: string | null): Promise<void> {
  await namespace.get(namespace.idFromName(roomName(room))).disconnect(userId)
}

/** Hands a WebSocket to the room it names. */
export async function open(namespace: RoomNamespace, request: Request, room: string): Promise<Response> {
  let id: unknown
  try {
    id = namespace.idFromString(room)
  } catch {
    // Cloudflare can tell an id it never made for this class, so a made-up one doesn't wake a room.
    return new Response(null, { status: 404 })
  }
  return namespace.get(id).fetch(request)
}
