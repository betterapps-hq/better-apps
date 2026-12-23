import type { PresenceAdapter } from "@better-apps/presence"
import { defaultBinding, disconnect, join, list, namespaceIn, open } from "./namespace.js"

/** Options for rooms in the app itself. */
export interface CloudflarePresenceOptions {
  /** The Durable Object binding rooms are found through. `PRESENCE_ROOM` by default. */
  binding?: string | undefined
}

/**
 * Keeps each record's room in a Durable Object of this app's own. The app exports the class, made with `presenceRoom`
 * from `@better-apps/presence-cloudflare/room`, and binds it.
 */
export function cloudflarePresence({ binding = defaultBinding }: CloudflarePresenceOptions = {}): PresenceAdapter {
  // Found when a room is first used, so tools that read the app's configuration in Node can load it.
  const rooms = async () => namespaceIn((await import("cloudflare:workers")).env, binding)
  return {
    createRooms: () => ({
      join: async (room, arrival) => join(await rooms(), room, arrival),
      list: async (room) => list(await rooms(), room),
      disconnect: async (room, { userId }) => disconnect(await rooms(), room, userId),
      open: async (request, room) => open(await rooms(), request, room)
    })
  }
}
