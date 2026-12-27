import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { useStore } from "@tanstack/react-form"
import { Link, useNavigate } from "@tanstack/react-router"
import { isEqual } from "es-toolkit"
import { useState } from "react"
import { PageHeader } from "../components/PageHeader"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { useEvents, type Series, type useSeries } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { warnOverlaps } from "../lib/warnOverlaps"
import { count } from "../lib/words"
import { placeOf } from "../locations/roomChoice"
import { useViewer } from "../session/useViewer"
import { AboutCard } from "./AboutCard"
import { settingsOf, valuesOf } from "./classForm"
import { PlanCard } from "./PlanCard"
import { usualRoom } from "./roomPlan"
import { SignUpFields } from "./SignUpFields"
import { useDateRooms } from "./useDateRooms"
import { useRoomPlan } from "./useRoomPlan"
import { WhereCard } from "./WhereCard"

interface EditClassFormProps {
  series: Series
  update: ReturnType<typeof useSeries>["update"]
  writeError: Error | null
}

/** Changes a class on every date that's ahead. */
export function EditClassForm({ series, update, writeError }: EditClassFormProps) {
  const { id, title, timeZone, resourceIds } = series
  const viewer = useViewer()
  const navigate = useNavigate()
  const giveDatesRooms = useDateRooms()
  const [openedAt] = useState(() => new Date().toISOString())
  const { events } = useEveryPage(useEvents({ seriesId: id, from: openedAt, limit: 100 }))
  const form = useAppForm({
    defaultValues: valuesOf(series, viewer.id),
    onSubmit: async ({ value }) => {
      const changed = await update({
        ...settingsOf(value, usualRoom(plan)?.id),
        allowConflicts: isMoving && plan.dates.some(({ inTheWay }) => inTheWay)
      })
      if (changed) {
        if (isMoving) {
          await giveDatesRooms(id, plan, value.room, changed.overlaps)
        }
        announce("Changes saved")
        warnOverlaps(changed.overlaps, timeZone)
        await navigate({ to: "/classes/$id", params: { id } })
      }
    }
  })
  const values = useStore(form.store, (state) => state.values)
  // A date that got a room of its own keeps it, and what's in the way of the others only matters once their room changes.
  const reached = events.filter((event) => isEqual(event.resourceIds, resourceIds))
  const dates = reached.map(({ startTime, endTime }) => ({ start: new Date(startTime), end: new Date(endTime) }))
  const plan = useRoomPlan(dates, values, { timeZone, seriesId: id })
  const isMoving = plan.picked !== null && plan.picked.id !== placeOf(series)
  const own = events.length - reached.length

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader title={`Edit ${title}`} about="To move or cancel a date, open it on the class’s page.">
          <Button variant="ghost" nativeButton={false} render={<Link to="/classes/$id" params={{ id }} />}>
            Cancel
          </Button>
          <form.Submit isDisabled={isMoving && plan.open.length > 0}>Save changes</form.Submit>
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns class-form-columns">
          <div className="stack gap-6">
            <AboutCard form={form} isNew={false} />
            <WhereCard form={form} plan={plan} dates={dates} timeZone={timeZone} />
          </div>
          <div className="stack gap-6">
            {isMoving && dates.length > 0 && (
              <PlanCard
                about={
                  own
                    ? `${count(own, "other date")} with a room of its own ${own === 1 ? "stays" : "stay"} there`
                    : "Every date that’s ahead"
                }
                plan={plan}
                choice={values.room}
                onChange={(room) => form.setFieldValue("room", room)}
                timeZone={timeZone}
              />
            )}
            <Card>
              <CardHeader>
                <h2>Sign-up</h2>
              </CardHeader>
              <CardContent className="stack gap-6">
                <SignUpFields form={form} />
              </CardContent>
            </Card>
          </div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
