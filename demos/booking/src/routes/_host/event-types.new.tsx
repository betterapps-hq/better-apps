import { createFileRoute } from "@tanstack/react-router"
import { EventTypeForm } from "../../eventTypes/EventTypeForm"
import { getEventType } from "../../scheduling/host.functions"

export const Route = createFileRoute("/_host/event-types/new")({
  loader: () => getEventType({ data: {} }),
  head: () => ({ meta: [{ title: "New event type | Better Booking" }] }),
  component: NewEventTypePage
})

function NewEventTypePage() {
  return <EventTypeForm loaded={Route.useLoaderData()} />
}
