import { Button } from "@buildkitgg/shadcn"
import { isEqual } from "@buildkitgg/typescript-utils"
import { PencilIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { formatRange } from "../lib/dates"
import { useRefusal } from "../lib/useRefusal"
import type { Location } from "../server/locations"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { ClosedDaysDialog } from "./ClosedDaysDialog"
import { HoursCard } from "./HoursCard"
import { HoursDialog } from "./HoursDialog"
import type { ComingChange } from "./openingHours"
import { useSaveHours } from "./useSaveHours"

interface PlaceHoursProps {
  schedule: Location["schedule"]
  now: Date
}

/** When a building is open. Whoever runs the studio can change its week, and close it on some days. */
export function PlaceHours({ schedule, now }: PlaceHoursProps) {
  const { isManager } = useViewer()
  const { writeError, saveDays } = useSaveHours(schedule)
  useRefusal(writeError)
  const [open, setOpen] = useState<"week" | "days" | null>(null)
  const close = () => setOpen(null)

  async function openAsUsual({ change, from, to }: ComingChange) {
    const dates = formatRange(from, to)
    const confirmed = await modals.confirm({
      title: `Remove ${dates}?`,
      description: "The usual hours count again, so people can book its rooms then.",
      confirmLabel: "Remove",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await saveDays((days) => days.filter((day) => !isEqual(day, change)), `${dates} is as usual again`)
    }
  }

  if (!isManager) {
    return <HoursCard hours={schedule} now={now} />
  }
  return (
    <>
      <HoursCard
        hours={schedule}
        now={now}
        change={
          <Button variant="outline" aria-label="Change opening hours" onClick={() => setOpen("week")}>
            <PencilIcon />
            Change
          </Button>
        }
        add={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Add a closed day or other hours"
            onClick={() => setOpen("days")}
          >
            <PlusIcon />
          </Button>
        }
        onRemove={(coming) => void openAsUsual(coming)}
      />
      {open === "week" && <HoursDialog schedule={schedule} onClose={close} />}
      {open === "days" && <ClosedDaysDialog schedule={schedule} onClose={close} />}
    </>
  )
}
