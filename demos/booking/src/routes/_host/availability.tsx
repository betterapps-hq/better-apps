import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { AvailabilityForm } from "../../availability/AvailabilityForm"
import { getAvailability } from "../../scheduling/host.functions"

export const Route = createFileRoute("/_host/availability")({
  validateSearch: z.object({
    /** Whose hours to show. The viewer's without it. */
    person: z.string().optional().catch(undefined)
  }),
  loaderDeps: ({ search: { person } }) => ({ person }),
  loader: ({ deps: { person } }) => getAvailability({ data: { userId: person } }),
  head: () => ({ meta: [{ title: "Availability | Better Booking" }] }),
  component: AvailabilityPage
})

function AvailabilityPage() {
  const loaded = Route.useLoaderData()
  return <AvailabilityForm key={loaded.userId} loaded={loaded} />
}
