import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from "@buildkitgg/shadcn"
import { CalendarIcon } from "lucide-react"
import { useState } from "react"
import { Person } from "../components/Person"
import { dateOf, daysBetween, formatLongDate, formatShortDate, weekdayName } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { count } from "../lib/words"
import { cancelDate, giveSeatTo, type ClassDetails, type ClassSeat } from "../scheduling/host.functions"
import { modals } from "../ui"
import { MoveDateDialog } from "./MoveDateDialog"
import { ownTime } from "./ownTime"

interface ClassDateCardProps {
  series: ClassDetails
  date: ClassDetails["dates"][number]
}

/** Since when someone waits, such as "Since Sunday". */
function waitingSince(since: string | null, now: string): string {
  const days = since ? daysBetween(since, now) : 0
  if (!since || days <= 0) {
    return "Since today"
  }
  return `Since ${days < 7 ? weekdayName(since) : formatShortDate(since)}`
}

/** One date of a class: who's coming, who's waiting, and what to change about it. */
export function ClassDateCard({ series, date }: ClassDateCardProps) {
  const { id: classId, dates, canEdit, now } = series
  const { people, waiting, isCancelled, start } = date
  const [isMoving, setMoving] = useState(false)
  const { isBusy, run } = useAction()
  const day = `${formatLongDate(start)}${ownTime(series, start)}`
  const canChange = canEdit && !isCancelled && start > now

  async function cancel() {
    const everyone = people.length + waiting.length
    const coming = `${count(people.length, "person is", "people are")} coming`
    const alsoWaiting = waiting.length ? ` and ${waiting.length} ${waiting.length === 1 ? "is" : "are"} waiting` : ""
    const emails = everyone === 1 ? "We’ll email them." : `We’ll email all ${everyone}.`
    const confirmed = await modals.confirm({
      title: `Cancel ${day}?`,
      description: `${everyone ? `${coming}${alsoWaiting}. ${emails}` : "Nobody has signed up yet."} The other dates stay as they are.`,
      confirmLabel: "Cancel this date",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => cancelDate({ data: { classId, dateId: date.id } }), { done: `${day} is cancelled` })
    }
  }

  const giveSeat = ({ bookingId, name }: ClassSeat) =>
    run(() => giveSeatTo({ data: { classId, dateId: date.id, bookingId } }), { done: `${name} has a seat` })

  return (
    <Card className="class-date">
      <CardHeader>
        <h2>{day}</h2>
        <CardDescription>
          {isCancelled ? "This date is cancelled." : `Only this date changes. The other ${dates.length - 1} stay.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* A full date opens on who's waiting for it. */}
        <Tabs key={date.id} defaultValue={waiting.length ? "waiting" : "coming"} className="class-people">
          <TabsList>
            <TabsTrigger value="coming">
              Coming <Badge variant="secondary">{people.length}</Badge>
            </TabsTrigger>
            <TabsTrigger value="waiting">
              Waitlist <Badge variant="secondary">{waiting.length}</Badge>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="coming">
            {people.length ? (
              <ul className="stack gap-1">
                {people.map((seat) => (
                  <li key={seat.bookingId} className="class-seat">
                    <Person name={seat.name} about={seat.answer ?? seat.email} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nobody yet.</p>
            )}
          </TabsContent>
          <TabsContent value="waiting">
            {waiting.length ? (
              <ol className="stack gap-1">
                {waiting.map((seat, index) => (
                  <li key={seat.bookingId} className="class-seat">
                    <span className="class-place">{index + 1}</span>
                    <Person name={seat.name} about={waitingSince(seat.waitingSince, now)} />
                    {canChange && (
                      <Button
                        className="push"
                        variant="outline"
                        size="sm"
                        aria-label={`Give a seat to ${seat.name}`}
                        aria-disabled={isBusy}
                        onClick={() => void giveSeat(seat)}
                      >
                        Give a seat
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">Nobody is waiting.</p>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
      {canChange && (
        <CardFooter className="card-buttons">
          <Button variant="outline" onClick={() => setMoving(true)}>
            <CalendarIcon />
            Move date
          </Button>
          <Button variant="destructive" aria-disabled={isBusy} onClick={() => void cancel()}>
            Cancel date
          </Button>
        </CardFooter>
      )}
      {isMoving && (
        <MoveDateDialog classId={classId} date={date} today={dateOf(now)} onClose={() => setMoving(false)} />
      )}
    </Card>
  )
}
