import { useRouter } from "@tanstack/react-router"
import { PageHeader } from "../components/PageHeader"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import type { Schedule, useSchedules } from "../lib/scheduling"
import { useBrowserTimeZone } from "../timeZones/useBrowserTimeZone"
import { HoursChanges } from "./HoursChanges"
import { valuesOf } from "./hoursForm"
import { PersonChoice } from "./PersonChoice"
import { WeeklyHours } from "./WeeklyHours"

interface AvailabilityFormProps {
  userId: string
  /** Such as "you" or "Grace Hopper". */
  whom: string
  /** Their hours, or `null` before they have any. */
  schedule: Schedule | null
  schedules: ReturnType<typeof useSchedules>
}

/** When someone can be booked: their usual week, and the dates that differ. */
export function AvailabilityForm({ userId, whom, schedule, schedules }: AvailabilityFormProps) {
  const { canManage, create, update, writeError } = schedules
  const router = useRouter()
  const browserTimeZone = useBrowserTimeZone()
  const form = useAppForm({
    defaultValues: valuesOf(schedule, browserTimeZone),
    onSubmit: async ({ value }) => {
      const saved = schedule
        ? await update(schedule, value)
        : await create({ ...value, name: "Working hours", isDefault: true })
      if (saved) {
        announce(schedule ? "Changes saved" : "Hours saved")
        // The pages for hosts show times in the zone of their hours.
        await router.invalidate()
      }
    }
  })
  const isDisabled = !canManage

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader
          title="Availability"
          about={
            schedule
              ? `People can only book ${whom} in these hours`
              : `Nobody can book ${whom} until these hours are saved`
          }
        >
          <PersonChoice userId={userId} />
          {canManage && <form.Submit>{schedule ? "Save changes" : "Save hours"}</form.Submit>}
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns availability-columns">
          <form.Field name="hours">
            {(hours) => (
              <form.Field name="timeZone">
                {(timeZone) => (
                  <WeeklyHours
                    hours={hours.state.value}
                    onChange={hours.handleChange}
                    timeZone={timeZone.state.value}
                    onTimeZoneChange={timeZone.handleChange}
                    isDisabled={isDisabled}
                  />
                )}
              </form.Field>
            )}
          </form.Field>
          <form.Field name="overrides">
            {({ state: { value }, handleChange }) => (
              <form.Subscribe selector={({ values }) => values.timeZone}>
                {(timeZone) => (
                  <HoursChanges changes={value} onChange={handleChange} timeZone={timeZone} isDisabled={isDisabled} />
                )}
              </form.Subscribe>
            )}
          </form.Field>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
