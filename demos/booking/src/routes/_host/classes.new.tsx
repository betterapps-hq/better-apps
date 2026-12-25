import { Button, Card, CardContent } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { ClassDatesCard } from "../../classes/ClassDatesCard"
import { ClassFields } from "../../classes/ClassFields"
import { detailsOf, type ClassDraft } from "../../classes/classForm"
import { PageHeader } from "../../components/PageHeader"
import { addDays } from "../../lib/dates"
import { useAction } from "../../lib/useAction"
import { classDates } from "../../scheduling/classDates"
import { createClass, getPlaces } from "../../scheduling/host.functions"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/classes/new")({
  loader: () => getPlaces(),
  head: () => ({ meta: [{ title: "New class | Better Booking" }] }),
  component: NewClassPage
})

function NewClassPage() {
  const { places, today, now } = Route.useLoaderData()
  const viewer = useViewer()
  const navigate = Route.useNavigate()
  const { isBusy, run } = useAction()
  const [draft, setDraft] = useState<ClassDraft>({
    title: "",
    hostId: viewer.id,
    location: places.find((place) => !place.endsWith("call")) ?? places[0] ?? "",
    capacity: 10,
    bookedAsWhole: false,
    question: "",
    hasWaitlist: true,
    days: [],
    startsAt: "18:00",
    endsAt: "19:00",
    from: today,
    until: addDays(today, 56),
    skip: null
  })
  const { days, startsAt, endsAt, from, until, skip, bookedAsWhole } = draft
  const dates = classDates({ days, from, until, skip }).filter((date) => `${date}T${startsAt}` > now)

  async function create() {
    const created = await run(
      () =>
        createClass({
          data: { ...detailsOf(draft), bookedAsWhole, days, startsAt, endsAt, from, until, skip }
        }),
      { done: `${draft.title} is on your booking page` }
    )
    if (created) {
      await navigate({ to: "/classes/$id", params: { id: created.value.id } })
    }
  }

  return (
    <form
      className="stack gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}
    >
      <PageHeader title="New class">
        <Button variant="ghost" nativeButton={false} render={<Link to="/event-types" />}>
          Cancel
        </Button>
        <Button type="submit" aria-disabled={isBusy}>
          Create class
        </Button>
      </PageHeader>
      <div className="columns class-form-columns">
        <Card>
          <CardContent className="stack gap-6">
            <ClassFields
              draft={draft}
              places={places}
              isNew
              onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
            />
          </CardContent>
        </Card>
        <ClassDatesCard dates={dates} skip={skip} today={today} />
      </div>
    </form>
  )
}
