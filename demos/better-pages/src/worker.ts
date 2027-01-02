import { CollaborationRoom } from "@better-apps/collaboration/cloudflare"
import handler from "@tanstack/react-start/server-entry"
import { upgrade } from "./server/roomBinding"

export class PageRoom extends CollaborationRoom {}
export default {
  fetch(request: Request, env: { VITE_PAGES_URL: string }) {
    if (new URL(request.url).pathname.startsWith("/rooms/")) {
      return upgrade(request, env.VITE_PAGES_URL)
    }
    return handler.fetch(request)
  }
}
