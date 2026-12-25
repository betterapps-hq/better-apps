import { createFileRoute } from "@tanstack/react-router"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { PageSkeleton } from "../../components/PageSkeleton"
import { EventTypeForm } from "../../eventTypes/EventTypeForm"
import { announce } from "../../lib/announce"
import { useEventType } from "../../lib/scheduling"
import { getEventTypeTitle } from "../../lib/titles.functions"

export const Route = createFileRoute("/_host/event-types/$id")({
  loader: ({ params: { id } }) => getEventTypeTitle({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData ?? "Event type"} | Better Booking` }] }),
  component: EventTypePage
})

function EventTypePage() {
  const { id } = Route.useParams()
  const title = Route.useLoaderData()
  const { eventType, viewer, state, error, refresh, update, writeError } = useEventType(id)
  if (!eventType) {
    return (
      <>
        <PageHeader title={title} />
        {state === "error" ? <LoadError error={error} onRetry={refresh} /> : <PageSkeleton />}
      </>
    )
  }
  return (
    <EventTypeForm
      key={id}
      eventType={eventType}
      canManage={viewer.canManage}
      writeError={writeError}
      onSave={async (settings) => {
        if (await update(settings)) {
          announce("Changes saved")
        }
      }}
    />
  )
}
