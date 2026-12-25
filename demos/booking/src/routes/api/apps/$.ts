import { createFileRoute } from "@tanstack/react-router"
import { handlers } from "../../../server/app.server"

// Better Apps answers POST /api/apps/{feature}/{action} here.
export const Route = createFileRoute("/api/apps/$")({
  server: { handlers }
})
