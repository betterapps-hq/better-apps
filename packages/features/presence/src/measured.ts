// What presence asks of its rooms, in the app's telemetry.
import type { Measure } from "better-apps"
import type { PresenceRooms } from "./adapter.js"

/**
 * The rooms, with each request to one recorded: what it was and how it went, never which room or who's in it. Wrap them
 * once for each call or route, or the same request is recorded twice.
 */
export function measured(rooms: PresenceRooms, measure: Measure): PresenceRooms {
  return {
    join: async (room, arrival) => measure("rooms.join", async () => rooms.join(room, arrival)),
    list: async (room) => measure("rooms.list", async () => rooms.list(room)),
    disconnect: async (room, options) => measure("rooms.disconnect", async () => rooms.disconnect(room, options)),
    // Rooms kept somewhere else have none, which is how the feature knows.
    ...(rooms.open && {
      open: async (request, room) => measure("rooms.open", async () => rooms.open!(request, room))
    })
  }
}
