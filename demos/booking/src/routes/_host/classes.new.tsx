import { previewDates } from "@better-apps/scheduling/client"
import { Button, Card, CardContent, CardHeader, FieldError } from "@buildkitgg/shadcn"
import { useStore } from "@tanstack/react-form"
import { createFileRoute, Link } from "@tanstack/react-router"
import { addMinutes, parseISO } from "date-fns"
import { AboutCard } from "../../classes/AboutCard"
import { datesOf, settingsOf, valuesOf, withoutDays, type ClassValues } from "../../classes/classForm"
import { PlanCard } from "../../classes/PlanCard"
import { usualRoom } from "../../classes/roomPlan"
import { SignUpFields } from "../../classes/SignUpFields"
import { useDateRooms } from "../../classes/useDateRooms"
import { useRoomPlan } from "../../classes/useRoomPlan"
import { WhereCard } from "../../classes/WhereCard"
import { PageHeader } from "../../components/PageHeader"
import { useAppForm } from "../../forms/useAppForm"
import { announce } from "../../lib/announce"
import { formatTimes, inZone, isoDate } from "../../lib/dates"
import { useEvents } from "../../lib/scheduling"
import { warnOverlaps } from "../../lib/warnOverlaps"
import { weekdayName, weekdayOf, weekdays } from "../../lib/weekdays"
import { joinNames } from "../../lib/words"
import { useViewer } from "../../session/useViewer"
import { timeZoneCity } from "../../timeZones/TimeZoneField"
import { useHostTimeZone } from "../../timeZones/useHostTimeZone"

export const Route = createFileRoute("/_host/classes/new")({
  head: () => ({ meta: [{ title: "New class | Better Booking" }] }),
  component: NewClassPage
})

/** When a new class is, or why it can't be then. */
function readDates(values: ClassValues, timeZone: string): Date[] | string {
  try {
    return previewDates({ ...datesOf(values), timeZone, limit: 365 })
  } catch (error) {
    return error instanceof Error ? error.message : "Pick other dates."
  }
}

/** Such as "Tuesdays and Thursdays, 6:00 to 7:30 PM in London". */
function describe({ first, otherDays, durationMinutes }: ClassValues, start: Date, timeZone: string): string {
  const days = weekdays.filter((day) => day === weekdayOf(first) || otherDays.includes(day))
  const times = formatTimes(start, addMinutes(start, Number(durationMinutes)), timeZone)
  return `${joinNames(days.map((day) => `${weekdayName(day)}s`))}, ${times} in ${timeZoneCity(timeZone)}`
}

function NewClassPage() {
  const viewer = useViewer()
  const timeZone = useHostTimeZone()
  const navigate = Route.useNavigate()
  const { create, writeError } = useEvents(null)
  const giveDatesRooms = useDateRooms()
  const form = useAppForm({
    defaultValues: valuesOf(null, viewer.id),
    onSubmit: async ({ value }) => {
      const made = await create({
        ...settingsOf(value, usualRoom(plan)?.id),
        ...datesOf(value),
        timeZone,
        bookedAsWhole: value.signUpFor === "class",
        isPublic: true,
        // The host has said what happens on the dates where its room isn't free.
        allowConflicts: plan.dates.some(({ inTheWay }) => inTheWay)
      })
      if (made?.seriesId) {
        await giveDatesRooms(made.seriesId, plan, value.room, made.overlaps)
        announce(`${value.title} is on your booking page`)
        warnOverlaps(made.overlaps, timeZone)
        await navigate({ to: "/classes/$id", params: { id: made.seriesId } })
      }
    }
  })
  const values = useStore(form.store, (state) => state.values)
  const starts = readDates(values, timeZone)
  const dates =
    typeof starts === "string"
      ? []
      : starts.map((start) => ({ start, end: addMinutes(start, Number(values.durationMinutes)) }))
  const plan = useRoomPlan(dates, values, { timeZone })
  const dayOf = ({ start }: { start: Date }) => parseISO(isoDate(inZone(start, timeZone)))
  const left = withoutDays(values, dates.map(dayOf), plan.open.map(dayOf))

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader title="New class">
          <Button variant="ghost" nativeButton={false} render={<Link to="/event-types" />}>
            Cancel
          </Button>
          <form.Submit isDisabled={plan.open.length > 0}>Create class</form.Submit>
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns class-form-columns">
          <div className="stack gap-6">
            <AboutCard form={form} isNew />
            <WhereCard form={form} plan={plan} dates={dates} timeZone={timeZone} />
          </div>
          <div className="stack gap-6">
            {dates[0] ? (
              <PlanCard
                about={describe(values, dates[0].start, timeZone)}
                plan={plan}
                choice={values.room}
                onChange={(room) => form.setFieldValue("room", room)}
                onSkip={
                  left
                    ? () => {
                        form.setFieldValue("first", left.first)
                        form.setFieldValue("otherDays", left.otherDays)
                        form.setFieldValue("daysOff", left.daysOff)
                      }
                    : undefined
                }
                timeZone={timeZone}
              />
            ) : (
              <Card>
                <CardHeader>
                  <h2>Dates</h2>
                </CardHeader>
                <CardContent>
                  <FieldError>{typeof starts === "string" ? starts : "No dates yet."}</FieldError>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader>
                <h2>Sign-up</h2>
              </CardHeader>
              <CardContent className="stack gap-6">
                <form.AppField name="signUpFor">
                  {({ Choice }) => (
                    <Choice
                      label="People sign up for"
                      items={[
                        { value: "date", label: "Any date, or all of them" },
                        { value: "class", label: "The whole class" }
                      ]}
                    />
                  )}
                </form.AppField>
                <SignUpFields form={form} />
              </CardContent>
            </Card>
          </div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
