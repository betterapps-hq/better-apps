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

/** Who a change is for, such as "2 people are coming and 1 is waiting. We’ll email all 3." */
function whoHears(coming: number, waiting: number): string {
  const all = coming + waiting
  if (!all) {
    return "Nobody has signed up yet."
  }
  const also = waiting ? ` and ${waiting} ${waiting === 1 ? "is" : "are"} waiting` : ""
  return `${count(coming, "person is", "people are")} coming${also}. We’ll email ${all === 1 ? "them" : `all ${all}`}.`
}

/** One date of a class: who's coming, who's waiting, and what to change about it. */
export function ClassDateCard({ dateId, waitingForClass, now }: ClassDateCardProps) {
  const { event, viewer, state, error, refresh, update, cancel, isPending, writeError } = useEvent(dateId)
  const [isMoving, setMoving] = useState(false)
  useRefusal(isMoving ? null : writeError)
  if (!event) {
    return state === "error" ? <LoadError error={error} onRetry={refresh} /> : <Skeleton style={{ height: 320 }} />
  }
  const { seriesId, status, reason, startTime, endTime, timeZone, coming } = event
  const day = formatLongDate(startTime, timeZone)
  const waiting = waitingForClass ?? event.waitlisted
  const isCancelled = status === "cancelled"
  const isOver = new Date(endTime) <= now
  const canChange = viewer.canManage && new Date(startTime) > now

  async function cancelDate() {
    const confirmed = await modals.confirm({
      title: `Cancel ${day}?`,
      description: `${whoHears(coming, waitingForClass === null ? waiting : 0)} The other dates stay as they are.`,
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
            : formatTimes(startTime, endTime, timeZone)}
        </CardDescription>
      </CardHeader>
      {!isCancelled && (
        <CardContent>
          {/* A full date opens on who's waiting for it. */}
          <Tabs key={dateId} defaultValue={waiting ? "waiting" : "coming"} className="class-people">
            <TabsList>
              <TabsTrigger value="coming">
                {isOver ? "Signed up" : "Coming"} <Badge variant="secondary">{coming}</Badge>
              </TabsTrigger>
              {(event.waitlist !== null || waiting > 0) && (
                <TabsTrigger value="waiting">
                  Waitlist <Badge variant="secondary">{waiting}</Badge>
                </TabsTrigger>
              )}
            </TabsList>
            <TabsContent value="coming">
              <ComingList event={event} canSeeAll={viewer.canManage} />
            </TabsContent>
            <TabsContent value="waiting">
              {waitingForClass !== null && seriesId ? (
                <ClassWaitlist seriesId={seriesId} />
              ) : (
                <DateWaitlist eventId={dateId} canPromote={canChange} />
              )}
            </TabsContent>
          </Tabs>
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
