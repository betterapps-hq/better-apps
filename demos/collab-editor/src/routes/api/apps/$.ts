import { createFileRoute } from "@tanstack/react-router"
import { handlers } from "../../../better-apps.server"

export const Route = createFileRoute("/api/apps/$")({ server: { handlers } })
