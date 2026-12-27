import { Link } from "@tanstack/react-router"
import { format } from "date-fns"
import { Clock3Icon } from "lucide-react"
import { LoadError } from "../components/LoadError"
import { formatTimes, inZone, isoDate } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { describeSeats } from "../lib/seats"
import { streetOf } from "../locations/mapsAddress"
import { PlacePhoto } from "../locations/PlacePhoto"
import { useRoomsOn, type InRoom } from "../locations/useRoomsOn"
import type { Location } from "../server/locations"
import { formatDayHours } from "../times/clock"
import { EventLink, lookOf, lookWords } from "./EventLink"
import { layOutRooms, type PlaceOnDay } from "./roomsDay"
import type { DayPart, Placed } from "./weekLayout"

interface CalendarRoomsProps {
  /** The buildings with rooms. */
  locations: readonly Location[]
  /** The building to show, or `null` for all of them. A phone has room for one. */
  shownId: string | null
  /** Such as `2027-01-12`. */
  date: string
  now: Date
}

/** Such as "Open 10 AM to 1 PM, student concert". */
const describeOpen = ({ open, note }: PlaceOnDay) =>
  [open.length ? `Open ${formatDayHours(open)}` : "Closed", note].filter(Boolean).join(", ")

/** A day of the rooms: a row for each by the hour, or on a phone a column. */
export function CalendarRooms({ locations, shownId, date, now }: CalendarRoomsProps) {
  const day = useRoomsOn(locations, () => date)
  const { first, last, places } = layOutRooms(
    locations.filter(({ id }) => !shownId || id === shownId),
    day.usesOf,
    date
  )
  const hours = last - first
  const onPhone = places[0]
  /** Where a part of the day goes, as a share of all of it. */
  const place = ({ start, end }: DayPart) => ({
    "--from": (start - first) / hours,
    "--share": (end - start) / hours
  })
  if (day.hasFailed) {
    return <LoadError of={day.loading} />
  }
  return (
    <>
      {locations.length > 1 && (
        <nav className="place-tabs" aria-label="Locations">
          {locations.map(({ id, name, photo }) => (
            <Link
              key={id}
              to="/"
              search={(previous) => ({ ...previous, location: id })}
              replace
              resetScroll={false}
              aria-current={id === (shownId ?? locations[0]!.id) ? "true" : undefined}
            >
              <PlacePhoto photo={photo} kind="location" />
              <span>{name}</span>
            </Link>
          ))}
        </nav>
      )}
      {onPhone && (onPhone.note || !onPhone.open.length) && (
        // Its header isn't in view on a phone, and an unusual day needs its reason.
        <p className="rooms-unusual" aria-hidden="true">
          <Clock3Icon />
          {describeOpen(onPhone)}
        </p>
      )}
      <div className="rooms-day" style={{ "--hours": hours }} aria-busy={!day.isReady}>
        <ol className="rooms-hours" aria-hidden="true">
          {Array.from({ length: hours }, (_, index) => (
            <li key={index}>{format(new Date(2027, 0, 1, first + index), "h a")}</li>
          ))}
        </ol>
        {places.map((item, index) => (
          <PlaceRooms
            key={item.location.id}
            item={item}
            isShown={index === 0}
            isLoading={!day.isReady}
            date={date}
            now={now}
            place={place}
            first={first}
            last={last}
          />
        ))}
      </div>
    </>
  )
}

interface PlaceRoomsProps {
  item: PlaceOnDay
  /** Whether it's the one that a phone shows. */
  isShown: boolean
  isLoading: boolean
  date: string
  now: Date
  place: (part: DayPart) => Record<"--from" | "--share", number>
  first: number
  last: number
}

function PlaceRooms({ item, isShown, isLoading, date, now, place, first, last }: PlaceRoomsProps) {
  const { location, closed, rooms } = item
  const { id, name, address, photo, schedule } = location
  const local = inZone(now, schedule.timeZone)
  const hour = local.getHours() + local.getMinutes() / 60
  const isNowShown = isoDate(local) === date && hour >= first && hour <= last
  return (
    <section className="rooms-place" data-shown={isShown || undefined} aria-labelledby={`place-${id}`}>
      <header>
        <PlacePhoto photo={photo} kind="location" />
        <h2 id={`place-${id}`}>
          <Link to="/locations/$id" params={{ id }}>
            {name}
          </Link>
        </h2>
        {address && <span className="muted">{streetOf(address)}</span>}
        <span className="push muted rooms-open">
          <Clock3Icon aria-hidden="true" />
          {describeOpen(item)}
        </span>
      </header>
      <ul className="rooms-list">
        {rooms.map(({ room, placed }) => (
          <li key={room.id}>
            <div className="rooms-name">
              <PlacePhoto photo={room.photo} kind="room" />
              <div>
                <h3 id={`room-${room.id}`}>{room.name}</h3>
                <p className="muted">Fits {room.people}</p>
              </div>
            </div>
            <div className="rooms-track">
              {closed.map((part) => (
                <span key={part.start} className="rooms-closed" style={place(part)} />
              ))}
              <ul aria-labelledby={`room-${room.id}`}>
                {placed.map((entry) => (
                  <RoomEntry
                    key={entry.event.event?.id ?? entry.event.startTime}
                    entry={entry}
                    style={place(entry)}
                    now={now}
                    timeZone={schedule.timeZone}
                  />
                ))}
              </ul>
              {!placed.length && <p className="visually-hidden">{isLoading ? "Loading" : "Nothing booked"}</p>}
            </div>
          </li>
        ))}
      </ul>
      {isNowShown && (
        <div className="rooms-now" aria-hidden="true">
          <span style={place({ start: hour, end: hour })} />
        </div>
      )}
    </section>
  )
}

interface RoomEntryProps {
  entry: Placed<InRoom>
  style: ReturnType<PlaceRoomsProps["place"]>
  now: Date
  timeZone: string
}

/** How many hours leave room for only a first name, and from how many there's room for the time too. */
const [short, long] = [0.6, 1.75]

function RoomEntry({ entry, style, now, timeZone }: RoomEntryProps) {
  const { event: use, start, end, lane, lanes } = entry
  const hours = end - start
  const place = { ...style, "--lane": lane, "--lanes": lanes }
  return use.event ? (
    <li className="room-entry" data-look={lookOf(use.event, now)} style={place}>
      <EventInRoom event={use.event} hours={hours} now={now} timeZone={timeZone} />
    </li>
  ) : (
    <li className="room-entry" data-look="kept" style={place}>
      <p>
        <strong>Taken</strong>
        <span className={hours >= long ? "room-entry-time" : "visually-hidden"}>
          {formatTimes(use.startTime, use.endTime, timeZone)}
        </span>
      </p>
    </li>
  )
}

interface EventInRoomProps extends Pick<RoomEntryProps, "now" | "timeZone"> {
  event: CalendarEvent
  /** How long it is. */
  hours: number
}

function EventInRoom({ event, hours, now, timeZone }: EventInRoomProps) {
  const { title, booking, startTime, endTime, coming, capacity } = event
  const look = lookOf(event, now)
  const isShort = hours < short
  const [first, ...others] = (booking?.name ?? title).split(" ")
  const rest = others.join(" ")
  // The bar and the place leave no doubt about what's counted.
  const seats = describeSeats(event).replace(/ coming$/, "")
  return (
    <EventLink event={event}>
      <strong>
        {first}
        {rest && <span className={isShort ? "visually-hidden" : undefined}> {rest}</span>}
      </strong>
      <span className={isShort ? "visually-hidden" : undefined}>{booking ? title : seats}</span>
      <span className={booking && hours >= long ? "room-entry-time" : "visually-hidden"}>
        {formatTimes(startTime, endTime, timeZone)}
        {lookWords[look]}
      </span>
      {!booking && look !== "past" && capacity !== null && (
        <span className="room-entry-seats" aria-hidden="true">
          <span style={{ width: `${Math.min(100, (100 * coming) / capacity)}%` }} />
        </span>
      )}
    </EventLink>
  )
}
