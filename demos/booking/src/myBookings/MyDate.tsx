import { hoursOn } from "@better-apps/scheduling/client"
import { Button } from "@buildkitgg/shadcn"
import { kebabCase } from "@buildkitgg/typescript-utils"
import { tzOffset } from "@date-fns/tz"
import { CalendarPlusIcon, Clock3Icon, DoorOpenIcon, MapIcon, MapPinIcon } from "lucide-react"
import { StatusBadge } from "../components/StatusBadge"
import { announce } from "../lib/announce"
import { formatLongDate, formatShortDate, formatTime, formatTimes, inZone, isoDate } from "../lib/dates"
import type { BookingEvent, useBooking } from "../lib/scheduling"
import { describeRoom } from "../locations/describeRoom"
import { mapsAddress } from "../locations/mapsAddress"
import { PlacePhoto } from "../locations/PlacePhoto"
import { roomAt, theRoom } from "../locations/roomNames"
import { photoOf, type SiteRoom } from "../site/useSitePlaces"
import { formatDayHours } from "../times/clock"
import { timeZoneCity } from "../timeZones/TimeZoneField"
import { calendarFile } from "./calendarFile"
import { confirmCancel, confirmLeave } from "./confirmations"
import { myStatus } from "./myStatus"

interface MyDateProps {
  event: BookingEvent
  open: ReturnType<typeof useBooking>
  room: SiteRoom | undefined
  /** Where the room's building is, once that's known. */
  place: { address: string; directions: string } | undefined
  /** The room that their other dates are in, when this one is somewhere else. */
  usual: SiteRoom | undefined
  now: Date
  timeZone: string
  onMove: () => void
}

/** One of a guest's dates: where to go, and what they can do about it. */
export function MyDate({ event, open, room, place, usual, now, timeZone, onMove }: MyDateProps) {
  const { title, startTime, endTime, location } = event
  const { label, tone } = myStatus(event, now)
  const address = place?.address
  const isAhead = new Date(endTime) > now && event.status !== "cancelled" && event.status !== "declined"
  const usualTime = open.events.every(
    (each) => formatTime(each.startTime, timeZone) === formatTime(startTime, timeZone)
  )
  const schedule = room?.location.schedule
  const zone = schedule?.timeZone ?? timeZone
  const hours = schedule && hoursOn(schedule, isoDate(inZone(startTime, zone))).hours
  const isFarAway = tzOffset(zone, new Date(startTime)) !== tzOffset(timeZone, new Date(startTime))
  const where = room ? describeRoom({ ...room, location: { ...room.location, address: address ?? "" } }) : location
  return (
    <section className="my-date" aria-labelledby="my-date">
      {room && (
        <div className="my-date-photo">
          <PlacePhoto photo={photoOf(room)} kind="room" />
          {usual && isAhead && (
            <span className="open-badge" data-open>
              <DoorOpenIcon aria-hidden="true" />
              New room for this date
            </span>
          )}
        </div>
      )}
      <div className="my-date-body">
        <div>
          <div className="row row-wrap">
            <h2 id="my-date">
              {formatLongDate(startTime, timeZone)}, {formatTimes(startTime, endTime, timeZone)}
            </h2>
            <StatusBadge tone={tone}>{label}</StatusBadge>
          </div>
          <p className="muted">
            {room
              ? `In ${roomAt(room)}${usual ? `, not ${theRoom(usual)}` : ""}.${usual && usualTime ? " Same time as always." : ""}`
              : location}
          </p>
        </div>
        {room && isAhead && (address || hours) && (
          <ul className="my-date-facts">
            {address && (
              <li>
                <MapPinIcon aria-hidden="true" />
                <div>
                  <strong>{address}</strong>
                  {place.directions && <p className="muted">{place.directions}</p>}
                </div>
              </li>
            )}
            {hours && hours.length > 0 && (
              <li>
                <Clock3Icon aria-hidden="true" />
                <div>
                  <strong>Open {formatDayHours(hours)}</strong>
                  <p className="muted">
                    At {room.location.name} that day{isFarAway && `, ${timeZoneCity(zone)} time`}
                  </p>
                </div>
              </li>
            )}
          </ul>
        )}
        {isAhead && (
          <div className="row row-wrap">
            {address && (
              <Button
                nativeButton={false}
                render={<a href={mapsAddress(address)} target="_blank" rel="noreferrer" aria-label="Open in Maps" />}
              >
                <MapIcon />
                Open in Maps
              </Button>
            )}
            {event.status === "confirmed" && (
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <a
                    href={calendarFile(event, where)}
                    download={`${kebabCase(title)}.ics`}
                    aria-label="Add to calendar"
                  />
                }
              >
                <CalendarPlusIcon />
                Add to calendar
              </Button>
            )}
            <DateActions event={event} open={open} now={now} timeZone={timeZone} onMove={onMove} />
          </div>
        )}
      </div>
    </section>
  )
}

/** What a guest can change about a date. */
function DateActions({ event, open, now, timeZone, onMove }: Omit<MyDateProps, "room" | "place" | "usual">) {
  const { events, isPending, cancel, answer } = open
  const day = formatShortDate(event.startTime, timeZone)
  const isWaiting = event.status === "waitlisted"

  async function cancelDate() {
    const longDay = formatLongDate(event.startTime, timeZone)
    const others = events.length > 1 ? "Your other dates stay as they are." : "You can book again any time."
    const isSure = isWaiting
      ? await confirmLeave(longDay)
      : await confirmCancel(longDay, `The time opens up for other people. ${others}`)
    if (isSure && (await cancel({ eventId: event.id }))) {
      announce(`${day} is cancelled`)
    }
  }

  const isComing = event.answer !== "no"

  async function sayWhether() {
    if (await answer({ answer: isComing ? "no" : "yes", eventId: event.id })) {
      announce(isComing ? "Your host knows you can’t make it" : "See you there")
    }
  }

  // Nobody gives up one date of a class that's booked as a whole. They say that they can't make it, until it starts.
  if (event.bookedAsWhole) {
    return (
      event.status === "confirmed" &&
      new Date(event.startTime) > now && (
        <Button variant="ghost" aria-disabled={isPending()} onClick={() => void sayWhether()}>
          {isComing ? "I can’t make this one" : "I can make it after all"}
        </Button>
      )
    )
  }
  return (
    <>
      {event.canReschedule && (
        <Button variant="outline" aria-label={`Move ${day}`} onClick={onMove}>
          Move
        </Button>
      )}
      {event.canCancel && (
        <Button
          variant="ghost"
          aria-label={isWaiting ? `Leave the waitlist for ${day}` : `Cancel ${day}`}
          aria-disabled={isPending()}
          onClick={() => void cancelDate()}
        >
          {isWaiting ? "Leave" : "Cancel"}
        </Button>
      )}
    </>
  )
}
