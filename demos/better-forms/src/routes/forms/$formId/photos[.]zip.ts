import { createFileRoute } from "@tanstack/react-router"
import { downloadPhotos } from "../../../server/downloads.server"

export const Route = createFileRoute("/forms/$formId/photos.zip")({
  server: { handlers: { GET: ({ request, params }) => downloadPhotos(request, params.formId) } }
})
