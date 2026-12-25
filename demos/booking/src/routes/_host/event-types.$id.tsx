import { createFileRoute } from "@tanstack/react-router"
import { EventTypeForm } from "../../eventTypes/EventTypeForm"
import { getEventType } from "../../scheduling/host.functions"

export const Route = createFileRoute("/_host/event-types/$id")({
  loader: ({ params: { id } }) => getEventType({ data: { id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.eventType?.title ?? "Event type"} | Better Booking` }]
  }),
  component: EventTypePage
})

function EventTypePage() {
  const loaded = Route.useLoaderData()
  return <EventTypeForm key={loaded.eventType?.id} loaded={loaded} />
}
