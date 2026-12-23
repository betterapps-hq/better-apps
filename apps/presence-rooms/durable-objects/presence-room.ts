import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import { defineDurableObject } from "void/durable"
import { roomRules } from "../../presence/src/room-rules"

/** Void names its binding after this, `PRESENCE_ROOM`, which `roomsHandler` looks for. */
export const PresenceRoom = defineDurableObject({
  name: "presence-room",
  class: presenceRoom({ subjects: roomRules })
})
export default PresenceRoom
