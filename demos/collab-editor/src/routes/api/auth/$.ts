import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../../server/auth.server"
import { handleAuth } from "../../../server/handleAuth"

// Better Auth answers sign-in, sign-out and session requests under /api/auth.
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuth(auth, request),
      POST: ({ request }) => handleAuth(auth, request)
    }
  }
})
