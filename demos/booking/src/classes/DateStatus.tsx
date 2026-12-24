import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { StatusBadge } from "../components/StatusBadge"
import { dateOf } from "../lib/dates"
import type { ClassDetails } from "../scheduling/host.functions"

interface DateStatusProps {
  classId: string
  date: ClassDetails["dates"][number]
  capacity: number
  now: string
  canEdit: boolean
}

/** What stands out about one date of a class, or the way to check people in when it's today. */
export function DateStatus({ classId, date, capacity, now, canEdit }: DateStatusProps) {
  const today = dateOf(now)
  if (date.isCancelled) {
    return <StatusBadge tone="destructive">Cancelled</StatusBadge>
  }
  if (dateOf(date.start) === today && canEdit) {
    return (
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<Link to="/classes/$id/check-in/$date" params={{ id: classId, date: today }} />}
      >
        Check in
      </Button>
    )
  }
  if (date.end <= now) {
    return <StatusBadge tone="neutral">Over</StatusBadge>
  }
  if (date.people.length >= capacity) {
    const waiting = date.waiting.length
    return <StatusBadge tone="warning">{waiting ? `Full, ${waiting} waiting` : "Full"}</StatusBadge>
  }
  return null
}
