import { CollaborationRoom } from "@better-apps/collaboration/cloudflare"
import handler from "@tanstack/react-start/server-entry"
import { upgrade } from "./server/roomBinding"

// Keep the existing Cloudflare class names bound to the account. All new rooms live in PAGE_ROOM.
export class PageRoom extends CollaborationRoom {}
export class PresenceRoom {
  fetch() {
    return new Response(null, { status: 410 })
  }
}
export default {
  fetch(request: Request, env: { VITE_PAGES_URL: string }) {
    if (new URL(request.url).pathname.startsWith("/rooms/")) {
      return upgrade(request, env.VITE_PAGES_URL)
    }
    return handler.fetch(request)
  }
}
