// The Worker's entry, which has the rooms' classes too.
import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import handler from "@tanstack/react-start/server-entry"
import { roomRules } from "./roomRules"

export { PageRoom } from "./text/pageRoom"
export const PresenceRoom = presenceRoom({ subjects: roomRules })
export default handler
