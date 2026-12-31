import { Button, Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { CalendarOffIcon, CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../components/LoadError"
import { formatShortDate } from "../lib/dates"
import { count } from "../lib/words"
import { PlacePhoto } from "../locations/PlacePhoto"
import { atStart, roomAt, theRoom, TheRoom } from "../locations/roomNames"
import type { PlacedRoom } from "../locations/useLocations"
import { chooseRoom, isShared, type PlannedDate, type RoomChoice, type RoomPlan } from "./roomPlan"
import type { useRoomPlan } from "./useRoomPlan"

/** The most dates that show before someone asks for all of them. */
const datesShown = 12

interface PlanCardProps {
  /** When it is, such as "Tuesdays, 5:30 to 6:30 PM in London". */
  about: string
  plan: ReturnType<typeof useRoomPlan>
  choice: RoomChoice
  onChange: (choice: RoomChoice) => void
  /** Takes the dates on which its room isn't free out of the class. */
  onSkip?: (() => void) | undefined
  timeZone: string
}

/** A class's dates with the room each one is in, and what to do about those where it isn't free. */
export function PlanCard({ about, plan, choice, onChange, onSkip, timeZone }: PlanCardProps) {
  const { dates, loading } = plan
  const [isAllShown, setAllShown] = useState(false)
  const shown = isAllShown ? dates : dates.slice(0, datesShown)
  const isAsking = plan.open.length > 0
  const hasAnswers = dates.some(({ inTheWay, isOpen }) => inTheWay && !isOpen)
  return (
    <section aria-label="Dates of this class">
      <Card className="class-plan">
        <CardHeader>
          <h2>
            <output>{count(dates.length, "date")}</output>
          </h2>
          <CardDescription>{about}</CardDescription>
        </CardHeader>
        <CardContent className="stack gap-6">
          <LoadError of={loading} />
          <PlanNotice plan={plan} choice={choice} onChange={onChange} onSkip={onSkip} timeZone={timeZone} />
          <ul className="lined">
            {shown.map((planned) => (
              <PlanDate
                key={planned.date.start.getTime()}
                planned={planned}
                isAsking={isAsking}
                hasRoom={!planned.isOpen && (!isAsking || hasAnswers)}
                isOther={planned.room !== plan.picked}
                isReady={plan.isReady}
                timeZone={timeZone}
              />
            ))}
          </ul>
          {dates.length > shown.length && (
            <div>
              <Button variant="outline" size="sm" onClick={() => setAllShown(true)}>
                Show all {dates.length}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}

/** What there is to say about the room, and to decide. */
function PlanNotice({ plan, choice, onChange, onSkip, timeZone }: Omit<PlanCardProps, "about">) {
  const { picked, offer, open, isReady, dates } = plan
  if (!picked || !isReady || !dates.length) {
    return null
  }
  if (open.length) {
    return (
      <fieldset className="plan-notice" aria-label="Its room isn’t free">
        <div className="row plan-notice-title">
          <span className="plan-mark">
            <TriangleAlertIcon aria-hidden="true" />
          </span>
          <output className="plan-words">
            <strong>
              {TheRoom(picked)} isn’t free on {describeOpen(plan, timeZone)}
            </strong>
            <span className="muted">{describeOffer(plan, picked)}</span>
          </output>
        </div>
        {offer && <OfferButton plan={plan} offer={offer} choice={choice} onChange={onChange} />}
        <div className="plan-buttons">
          {onSkip && (
            <Button variant="outline" onClick={onSkip}>
              Skip {open.length === 1 ? "it" : "them"}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              onChange({ ...choice, kept: [...choice.kept, ...open.map(({ start }) => start.toISOString())] })
            }
          >
            Keep {theRoom(picked)} anyway
          </Button>
        </div>
      </fieldset>
    )
  }
  const kept = dates.filter(({ isKept }) => isKept).length
  return (
    <div className="plan-notice" data-settled>
      <CircleCheckIcon aria-hidden="true" />
      <output className="plan-words grow">
        <strong>Every date has a room</strong>
        <span>
          {kept
            ? `${TheRoom(picked)} is taken or closed on ${kept === dates.length ? "all" : kept} of them.`
            : "People see where each one is."}
        </span>
      </output>
      {(kept > 0 || isShared(plan)) && (
        <Button variant="ghost" onClick={() => onChange(chooseRoom(choice.picked))}>
          Undo
        </Button>
      )}
    </div>
  )
}

/** The dates to decide about, such as "4 dates" or "Tue, Feb 16". */
function describeOpen({ open, dates }: RoomPlan, timeZone: string): string {
  if (open.length === 1) {
    return formatShortDate(open[0]!.start, timeZone)
  }
  return open.length === dates.length ? "any of these dates" : `${open.length} dates`
}

/** Which other room is free on those dates, such as "The Studio at Hollis Street is." */
function describeOffer({ offer, open }: RoomPlan, picked: PlacedRoom): string {
  if (!offer) {
    return `No other room that fits is free ${open.length === 1 ? "then" : "on any of them"}.`
  }
  const { room, dates } = offer
  const where = room.location.id === picked.location.id ? TheRoom(room) : atStart(roomAt(room))
  return `${where} is${dates < open.length ? ` on ${dates} of them` : ""}.`
}

interface OfferButtonProps extends Pick<PlanCardProps, "choice" | "onChange"> {
  plan: RoomPlan
  offer: NonNullable<RoomPlan["offer"]>
}

/** Puts the dates that are left in the other room, or all of them when it's the only one that's free at all. */
function OfferButton({ plan: { open, dates }, offer, choice, onChange }: OfferButtonProps) {
  const use = `Use ${theRoom(offer.room)}`
  if (offer.dates === dates.length) {
    return <Button onClick={() => onChange(chooseRoom(offer.room.id))}>{use} instead</Button>
  }
  const all = open.length === 1 ? "that date" : `those ${open.length}`
  const which = offer.dates < open.length ? `${offer.dates} of them` : all
  return (
    <Button onClick={() => onChange({ ...choice, others: [...choice.others, offer.room.id] })}>
      {use} on {which}
    </Button>
  )
}

interface PlanDateProps {
  planned: PlannedDate
  /** Whether there are dates to decide about, so each one says how it stands. */
  isAsking: boolean
  /** Whether it shows its room, instead of whether that's free. */
  hasRoom: boolean
  /** Whether it's in another room than most. */
  isOther: boolean
  isReady: boolean
  timeZone: string
}

function PlanDate({ planned, isAsking, hasRoom, isOther, isReady, timeZone }: PlanDateProps) {
  const { date, room, isOpen } = planned
  const reason = planned.inTheWay
  const Reason = reason?.isClosed ? CalendarOffIcon : CircleAlertIcon
  const Mark = isOpen ? Reason : CircleCheckIcon
  return (
    <li className="plan-date" data-clash={(isOpen && !reason?.isClosed) || undefined}>
      {room && isReady && isAsking && <Mark aria-hidden="true" data-free={!isOpen || undefined} />}
      <strong>{formatShortDate(date.start, timeZone)}</strong>
      {room && isReady && !hasRoom && (
        <span className={isOpen ? undefined : "muted"}>{isOpen ? reason?.words : "Free"}</span>
      )}
      {room && isReady && hasRoom && (
        <>
          <PlacePhoto photo={room.photo} kind="room" className="event-room-photo" />
          <span className="plan-room">
            <strong data-other={isOther || undefined}>{room.name}</strong>{" "}
            <span className="muted">{reason && !isOther ? reason.words : room.location.name}</span>
          </span>
        </>
      )}
    </li>
  )
}
