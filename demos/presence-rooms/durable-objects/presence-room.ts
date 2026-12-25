import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import { defineDurableObject } from "void/durable"
import { roomRules } from "../../collab-editor/src/roomRules"

/** Void names its binding after this, `PRESENCE_ROOM`, which `roomsHandler` looks for. */
export default defineDurableObject({
  name: "presence-room",
  class: presenceRoom({ subjects: roomRules })
})
