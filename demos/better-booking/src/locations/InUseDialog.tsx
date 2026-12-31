import { Button, DialogFooter } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronRightIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Panel } from "../components/Panel"
import type { RoomUse } from "../server/roomUses"
import { describeUse } from "./describeUse"

interface InUseDialogProps {
  /** The room's or the building's. */
  name: string
  about: string
  uses: readonly RoomUse[]
  onClose: () => void
}

/** Shows what's still in a room or a building, each a link to where it can get another room. */
export function InUseDialog({ name, about, uses, onClose }: InUseDialogProps) {
  return (
    <Panel title={`${name} is still in use`} about={about} size="narrow" onClose={onClose}>
      <ul className="lined uses">
        {uses.map((use) => {
          const { name: title, about: when } = describeUse(use)
          return (
            <li key={use.id}>
              <UseLink use={use}>
                <span className="grow">
                  <strong>{title}</strong>
                  <span className="muted">{when}</span>
                </span>
                <ChevronRightIcon aria-hidden="true" />
              </UseLink>
            </li>
          )
        })}
      </ul>
      <DialogFooter>
        <Button onClick={onClose}>Close</Button>
      </DialogFooter>
    </Panel>
  )
}

/** Opens where it gets another room: its form, or for a date that has a room of its own, that date. */
function UseLink({ use: { kind, id, dates }, children }: { use: RoomUse; children: ReactNode }) {
  if (kind === "eventType" || !dates) {
    return (
      <Link to="/event-types/$id" params={{ id }}>
        {children}
      </Link>
    )
  }
  if (kind === "booking") {
    return (
      <Link to="/" search={{ booking: id }}>
        {children}
      </Link>
    )
  }
  return dates.recurrence ? (
    <Link to="/classes/$id/edit" params={{ id }}>
      {children}
    </Link>
  ) : (
    <Link to="/classes/$id" params={{ id }} search={{ date: dates.eventId }}>
      {children}
    </Link>
  )
}
