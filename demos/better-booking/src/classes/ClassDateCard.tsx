import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from "@buildkitgg/shadcn"
import { CalendarIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../components/LoadError"
import { announce } from "../lib/announce"
import { formatLongDate, formatTimes } from "../lib/dates"
import { useEvent } from "../lib/scheduling"
import { useRefusal } from "../lib/useRefusal"
import { count } from "../lib/words"
import { whoIsComing } from "../locations/ChangeRoomDialog"
import { EventRoom } from "../locations/EventRoom"
import { modals } from "../ui"
import { ComingList } from "./ComingList"
import { MoveDateDialog } from "./MoveDateDialog"
import { ClassWaitlist, DateWaitlist } from "./Waitlist"

interface ClassDateCardProps {
  dateId: string
  /** How many wait for the class when people sign up for all of it, or `null` when each date has its own waitlist. */
  waitingForClass: number | null
  now: Date
}

/** One date of a class: who's coming, who's waiting, and what to change about it. */
export function ClassDateCard({ dateId, waitingForClass, now }: ClassDateCardProps) {
  const date = useEvent(dateId)
  const { event, viewer, state, update, cancel, isPending, writeError } = date
  const [isMoving, setMoving] = useState(false)
  useRefusal(isMoving ? null : writeError)
  if (!event) {
    return state === "error" ? <LoadError of={date} /> : <Skeleton style={{ height: 320 }} />
  }
  const { status, reason, startTime, endTime, timeZone, coming } = event
  const day = formatLongDate(startTime, timeZone)
  const isCancelled = status === "cancelled"
  const isOver = new Date(endTime) <= now
  const canChange = viewer.canManage && new Date(startTime) > now

  async function cancelDate() {
    const confirmed = await modals.confirm({
      title: `Cancel ${day}?`,
      description: "We’ll email the people on it. The other dates stay as they are.",
      confirmLabel: "Cancel this date",
      cancelLabel: "Keep it"
    })
    if (confirmed && (await cancel())) {
      announce(`${day} is cancelled`)
    }
  }

  async function bringBack() {
    if (await update({ status: "scheduled" })) {
      announce(`${day} is back on`)
    }
  }

  return (
    <Card className="class-date">
      <CardHeader>
        <h2>{day}</h2>
        <CardDescription>
          {isCancelled
            ? `This date is cancelled.${reason ? ` ${reason}.` : ""}`
            : `${formatTimes(startTime, endTime, timeZone)}.${canChange ? " What you change here is only for this date." : ""}`}
        </CardDescription>
      </CardHeader>
      {!isCancelled && !viewer.canManage && (
        <CardContent>
          <EventRoom event={event} coming={coming} who={whoIsComing(coming)} canChange={false} />
          <p className="muted">
            {count(coming, "person", "people")} {isOver ? "signed up" : "coming"}. You can see who in classes you host.
          </p>
        </CardContent>
      )}
      {!isCancelled && viewer.canManage && (
        <CardContent>
          <EventRoom event={event} coming={coming} who={whoIsComing(coming)} canChange={canChange} />
          <DatePeople
            key={dateId}
            event={event}
            waitingForClass={waitingForClass}
            isOver={isOver}
            canPromote={canChange}
          />
        </CardContent>
      )}
      {canChange && (
        <CardFooter className="card-buttons">
          {isCancelled ? (
            <Button variant="outline" aria-disabled={isPending()} onClick={() => void bringBack()}>
              Bring it back
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => setMoving(true)}>
                <CalendarIcon />
                Move date
              </Button>
              <Button variant="destructive" aria-disabled={isPending()} onClick={() => void cancelDate()}>
                Cancel date
              </Button>
            </>
          )}
        </CardFooter>
      )}
      {isMoving && (
        <MoveDateDialog event={event} update={update} writeError={writeError} onClose={() => setMoving(false)} />
      )}
    </Card>
  )
}

interface DatePeopleProps extends Pick<ClassDateCardProps, "waitingForClass"> {
  event: NonNullable<ReturnType<typeof useEvent>["event"]>
  isOver: boolean
  canPromote: boolean
}

/** Who's coming to a date, and who's waiting for it. */
function DatePeople({ event, waitingForClass, isOver, canPromote }: DatePeopleProps) {
  const { id, seriesId, coming, waitlist, waitlisted } = event
  const waiting = waitingForClass ?? waitlisted
  // A full date opens on who's waiting for it, and stays there once they all have a seat.
  const [picked, setPicked] = useState(waiting ? "waiting" : "coming")
  const hasWaitlist = waitlist !== null || waiting > 0
  return (
    <Tabs
      value={hasWaitlist ? picked : "coming"}
      onValueChange={(next: string) => setPicked(next)}
      className="class-people"
    >
      <TabsList>
        <TabsTrigger value="coming">
          {isOver ? "Signed up" : "Coming"} <Badge variant="secondary">{coming}</Badge>
        </TabsTrigger>
        {hasWaitlist && (
          <TabsTrigger value="waiting">
            Waitlist <Badge variant="secondary">{waiting}</Badge>
          </TabsTrigger>
        )}
      </TabsList>
      <TabsContent value="coming">
        <ComingList eventId={id} />
      </TabsContent>
      <TabsContent value="waiting">
        {waitingForClass !== null && seriesId ? (
          <ClassWaitlist seriesId={seriesId} />
        ) : (
          <DateWaitlist eventId={id} canPromote={canPromote} />
        )}
      </TabsContent>
    </Tabs>
  )
}
