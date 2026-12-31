import { Button } from "@buildkitgg/shadcn"
import { sortBy } from "@buildkitgg/typescript-utils"
import { LoadError } from "../components/LoadError"
import { Person } from "../components/Person"
import { announce } from "../lib/announce"
import { useAttendees, useSeries, type Attendee } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { useRefusal } from "../lib/useRefusal"

const waiting = { status: ["offered", "waitlisted"], limit: 100 } as const

/** Who's waiting for a seat on one date. */
export function DateWaitlist({ eventId, canPromote }: { eventId: string; canPromote: boolean }) {
  const list = useEveryPage(useAttendees({ eventId }, waiting))
  return <Waitlist list={list} canPromote={canPromote} />
}

/** Who's waiting for a seat in a class that people sign up for as a whole. */
export function ClassWaitlist({ seriesId }: { seriesId: string }) {
  const list = useEveryPage(useAttendees({ seriesId }, waiting))
  const { viewer } = useSeries(seriesId)
  return <Waitlist list={list} canPromote={viewer.canManage} />
}

interface WaitlistProps {
  /** Who's waiting, for a date or for the whole class. */
  list: Pick<
    ReturnType<typeof useAttendees>,
    "attendees" | "state" | "error" | "refresh" | "writeError" | "isPending"
  > & {
    promote: (attendee: Attendee) => Promise<unknown>
  }
  canPromote: boolean
}

function Waitlist({ list, canPromote }: WaitlistProps) {
  const { attendees, state, writeError, isPending, promote } = list
  useRefusal(writeError)
  if (state === "error") {
    return <LoadError of={list} />
  }
  if (!attendees.length) {
    return <p className="muted">{state === "ready" ? "Nobody is waiting." : "Loading"}</p>
  }
  async function giveSeat(attendee: Attendee) {
    if (await promote(attendee)) {
      announce(`${attendee.name} has a seat`)
    }
  }
  // Whoever signed up first isn't always next: people who leave and come back wait at the end.
  const inTurn = sortBy(attendees, [({ waitlistPosition }) => waitlistPosition ?? 0])
  return (
    <ol className="stack gap-1">
      {inTurn.map((attendee) => {
        const { id, name, email, status, waitlistPosition } = attendee
        return (
          <li key={id} className="class-seat">
            <span className="class-place">{waitlistPosition}</span>
            <Person
              name={name ?? email ?? "Someone"}
              about={status === "offered" ? "We’ve offered them a seat" : email}
            />
            {canPromote && (
              <Button
                className="push"
                variant="outline"
                size="sm"
                aria-label={`Give a seat to ${name}`}
                aria-disabled={isPending()}
                onClick={() => void giveSeat(attendee)}
              >
                Give a seat
              </Button>
            )}
          </li>
        )
      })}
    </ol>
  )
}
