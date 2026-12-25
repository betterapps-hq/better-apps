import { Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import type { ReactNode } from "react"
import { RecordFiles } from "../files/RecordFiles"
import { joinNames } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { useLoaded } from "../lib/useLoaded"
import { subjectTypes } from "../scheduling/feature"
import { keepBooking, type MyBooking } from "../scheduling/guest.functions"
import { startGuestSession } from "../session/guestSession"

/** The files on a guest's appointment, which they can add to, or the ones their class shares with them. */
export function BookingFiles({ booking }: { booking: MyBooking }) {
  const { id: bookingId, classId, hosts, isMine } = booking
  const { run } = useAction()
  // A class's files are for people with a seat. The link in an email opens the booking and not the class, so this
  // browser keeps the booking first.
  const { isLoading } = useLoaded(bookingId, async () => {
    if (classId && !isMine) {
      await startGuestSession()
      await keepBooking({ data: { bookingId } })
    }
    return null
  })
  const about = classId
    ? "Everyone in the class can open these"
    : `Only you and ${joinNames(hosts.map(({ name }) => name))} can open these`
  const card = ({ add, list }: { add?: ReactNode; list: ReactNode }) => (
    <Card>
      <CardHeader>
        <h2>Files</h2>
        <CardDescription>{about}</CardDescription>
        {add && <CardAction>{add}</CardAction>}
      </CardHeader>
      <CardContent>{list}</CardContent>
    </Card>
  )

  if (isLoading) {
    return card({ list: <p className="muted">Loading files</p> })
  }
  return (
    <RecordFiles
      subjectType={classId ? subjectTypes.class : subjectTypes.booking}
      subjectId={classId ?? bookingId}
      canChange={!classId}
      addLabel="Add file"
      nameOf={(userId) => hosts.find(({ id }) => id === userId)?.name ?? (classId ? undefined : "you")}
      beforeAdd={async () => {
        if (!isMine) {
          await startGuestSession()
          await run(() => keepBooking({ data: { bookingId } }))
        }
      }}
    >
      {card}
    </RecordFiles>
  )
}
