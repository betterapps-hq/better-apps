import { createFileRoute } from "@tanstack/react-router"
import { EventTypeForm } from "../../eventTypes/EventTypeForm"
import { announce } from "../../lib/announce"
import { useEventTypes } from "../../lib/scheduling"

export const Route = createFileRoute("/_host/event-types/new")({
  head: () => ({ meta: [{ title: "New event type | Better Booking" }] }),
  component: NewEventTypePage
})

function NewEventTypePage() {
  const navigate = Route.useNavigate()
  const { create, writeError } = useEventTypes(null)
  return (
    <EventTypeForm
      eventType={null}
      canManage
      writeError={writeError}
      onSave={async (settings) => {
        const made = await create({ ...settings, isPublic: true })
        if (made) {
          announce(`${made.eventType.title} is on your booking page`)
          await navigate({ to: "/event-types/$id", params: { id: made.eventType.id } })
        }
      }}
    />
  )
}
