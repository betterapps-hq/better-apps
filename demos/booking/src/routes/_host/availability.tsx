import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { AvailabilityForm } from "../../availability/AvailabilityForm"
import { PersonChoice } from "../../availability/PersonChoice"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { PageSkeleton } from "../../components/PageSkeleton"
import { useSchedules } from "../../lib/scheduling"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/availability")({
  validateSearch: z.object({
    /** Whose hours to show. The viewer's without it. */
    person: z.string().optional().catch(undefined)
  }),
  head: () => ({ meta: [{ title: "Availability | Better Booking" }] }),
  component: AvailabilityPage
})

function AvailabilityPage() {
  const { id: viewerId, people } = useViewer()
  const { person: userId = viewerId } = Route.useSearch()
  const list = useSchedules(userId)
  const { schedules, state, error, refresh } = list
  if (state !== "ready") {
    return (
      <>
        <PageHeader title="Availability">
          <PersonChoice userId={userId} />
        </PageHeader>
        {state === "error" ? <LoadError error={error} onRetry={refresh} /> : <PageSkeleton />}
      </>
    )
  }
  // Event types go by the default one.
  const schedule = schedules.find(({ isDefault }) => isDefault) ?? null
  const person = people.find(({ id }) => id === userId)
  return (
    <AvailabilityForm
      key={`${userId} ${schedule?.id}`}
      userId={userId}
      whom={userId === viewerId || !person ? "you" : person.name}
      schedule={schedule}
      schedules={list}
    />
  )
}
