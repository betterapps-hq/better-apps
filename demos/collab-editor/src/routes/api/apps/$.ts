import { createFileRoute } from "@tanstack/react-router"
import { handlers } from "../../../server/app.server"

// Better Apps answers every feature's calls here, such as GET /api/apps/mentions.
export const Route = createFileRoute("/api/apps/$")({
  server: { handlers }
})
