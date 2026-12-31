import { createFileRoute } from "@tanstack/react-router"
import { handlers } from "../../../better-apps.server"

// Better Apps answers every feature's calls here, such as GET /api/apps/domains.
export const Route = createFileRoute("/api/apps/$")({
  server: { handlers }
})
