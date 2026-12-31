import { Button, DialogFooter } from "@buildkitgg/shadcn"
import { pick } from "@buildkitgg/typescript-utils"
import { GlobeIcon } from "lucide-react"
import { useState } from "react"
import { WeekHours } from "../availability/WeekHours"
import { Panel } from "../components/Panel"
import { useAppForm } from "../forms/useAppForm"
import type { Location } from "../server/locations"
import { timeZoneCity, TimeZoneField } from "../timeZones/TimeZoneField"
import { useSaveHours } from "./useSaveHours"

interface HoursDialogProps {
  schedule: Location["schedule"]
  onClose: () => void
}

/** Changes a building's usual week. */
export function HoursDialog({ schedule, onClose }: HoursDialogProps) {
  const { writeError, saveWeek } = useSaveHours(schedule)
  const [before] = useState(() => pick(schedule, ["timeZone", "hours"]))
  const form = useAppForm({
    defaultValues: before,
    onSubmit: async ({ value }) => {
      if (await saveWeek(value, "Opening hours saved")) {
        onClose()
      }
    }
  })
  return (
    <Panel
      title="Opening hours"
      about="Its rooms can’t be booked outside these. What’s booked already stays."
      size="wide"
      onClose={onClose}
    >
      <form.AppForm>
        <form.Form className="stack gap-6">
          <div className="stack gap-3">
            <form.Field name="timeZone">
              {({ state: { value }, handleChange }) => (
                <TimeZoneField value={value} onChange={handleChange} icon={<GlobeIcon />} nameOf={timeZoneCity} />
              )}
            </form.Field>
            <form.Field name="hours">
              {({ state: { value }, handleChange }) => <WeekHours hours={value} onChange={handleChange} isPlace />}
            </form.Field>
          </div>
          <form.Refusal error={writeError} />
          <DialogFooter>
            <Button variant="outline" className="panel-cancel" onClick={onClose}>
              Cancel
            </Button>
            <form.Submit busy="Saving">Save</form.Submit>
          </DialogFooter>
        </form.Form>
      </form.AppForm>
    </Panel>
  )
}
