// The Worker's entry when rooms run in this app.
import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import handler from "@tanstack/react-start/server-entry"
import { roomRules } from "./roomRules"

export { PageRoom } from "./text/pageRoom"
export const PresenceRoom = presenceRoom({ subjects: roomRules })
export default handler
