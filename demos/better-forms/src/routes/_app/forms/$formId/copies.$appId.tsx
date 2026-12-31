import { createFileRoute, Navigate } from "@tanstack/react-router"
import { z } from "zod"
import { AppPage } from "../../../../copies/AppPage"
import { useFreshCopies } from "../../../../copies/useFreshCopies"
import { useWebhookDestination } from "../../../../copies/webhooks"
import { getPulse } from "../../../../lib/pulse.functions"

export const Route = createFileRoute("/_app/forms/$formId/copies/$appId")({
  validateSearch: z.object({
    /** The copy that's open. */
    copy: z.string().max(100).optional().catch(undefined)
  }),
  loader: ({ params }) => getPulse({ data: { formId: params.formId } }),
  component: App
})

function App() {
  const { formId, appId } = Route.useParams()
  const { copy } = Route.useSearch()
  const { destination, state } = useWebhookDestination(appId)
  useFreshCopies(Route.useLoaderData(), formId)
  if (destination) {
    return <AppPage key={appId} formId={formId} app={destination} openId={copy} />
  }
  // One that's removed has nothing to show.
  return state === "error" ? <Navigate to="/forms/$formId/copies" params={{ formId }} replace /> : null
}
