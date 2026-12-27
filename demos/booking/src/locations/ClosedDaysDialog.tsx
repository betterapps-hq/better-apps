import { AddChangeDialog } from "../availability/AddChangeDialog"
import { withChange } from "../availability/hoursForm"
import type { Location } from "../server/locations"
import { useSaveHours } from "./useSaveHours"

interface ClosedDaysDialogProps {
  schedule: Location["schedule"]
  onClose: () => void
}

/** Closes a building on some days, or gives them other hours. */
export function ClosedDaysDialog({ schedule, onClose }: ClosedDaysDialogProps) {
  const { writeError, save } = useSaveHours(schedule)
  return (
    <AddChangeDialog
      isPlace
      writeError={writeError}
      onAdd={async (added) => {
        if (await save({ overrides: withChange(schedule.overrides, added) }, "Changes saved")) {
          onClose()
        }
      }}
      onClose={onClose}
    />
  )
}
