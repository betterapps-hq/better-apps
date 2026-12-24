import { Button } from "@buildkitgg/shadcn"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { Choice } from "../components/Choice"
import { PageHeader } from "../components/PageHeader"
import { useAction } from "../lib/useAction"
import { saveAvailability, type getAvailability } from "../scheduling/host.functions"
import { useViewer } from "../session/useViewer"
import { HoursChanges } from "./HoursChanges"
import { WeeklyHours } from "./WeeklyHours"

interface AvailabilityFormProps {
  loaded: Awaited<ReturnType<typeof getAvailability>>
}

/** When someone can be booked: their usual week, and the dates that differ. */
export function AvailabilityForm({ loaded }: AvailabilityFormProps) {
  const { userId, today, canEdit } = loaded
  const { id: viewerId, people } = useViewer()
  const navigate = useNavigate()
  const { isBusy, run } = useAction()
  const [weekly, setWeekly] = useState(loaded.weekly)
  const [changes, setChanges] = useState(loaded.changes)
  const person = people.find(({ id }) => id === userId)

  return (
    <form
      className="stack gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void run(() => saveAvailability({ data: { userId, weekly, changes } }), { done: "Changes saved" })
      }}
    >
      <PageHeader
        title="Availability"
        about={
          userId === viewerId || !person
            ? "People can only book you in these hours"
            : `People can only book ${person.name} in these hours`
        }
      >
        <Choice
          label="Whose hours"
          className="availability-person"
          items={people.map(({ id, name }) => ({ value: id, label: name }))}
          value={userId}
          onChange={(next) =>
            void navigate({ to: "/availability", search: { person: next === viewerId ? undefined : next } })
          }
        />
        {canEdit && (
          <Button type="submit" aria-disabled={isBusy}>
            Save changes
          </Button>
        )}
      </PageHeader>
      <div className="columns availability-columns">
        <WeeklyHours weekly={weekly} onChange={setWeekly} isDisabled={!canEdit} />
        <HoursChanges changes={changes} today={today} onChange={setChanges} isDisabled={!canEdit} />
      </div>
    </form>
  )
}
