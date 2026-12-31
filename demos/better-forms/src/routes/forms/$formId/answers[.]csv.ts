import { createFileRoute } from "@tanstack/react-router"
import { downloadSpreadsheet } from "../../../server/downloads.server"

export const Route = createFileRoute("/forms/$formId/answers.csv")({
  server: { handlers: { GET: ({ request, params }) => downloadSpreadsheet(request, params.formId) } }
})
