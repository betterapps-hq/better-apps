import { createFileRoute, notFound } from "@tanstack/react-router"
import { LoadError } from "../../components/LoadError"
import { useNow } from "../../lib/useNow"
import { HoursCard } from "../../locations/HoursCard"
import { LocationHeader } from "../../locations/LocationHeader"
import { OpenNotice } from "../../locations/OpenNotice"
import { RoomCard } from "../../locations/RoomCard"
import { placeDay } from "../../locations/roomDay"
import { StillToCome } from "../../locations/StillToCome"
import { useRoomUses } from "../../locations/useRoomUses"
import { useTodaysEvents } from "../../locations/useTodaysEvents"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/locations/$id")({
  // The layout around it has the locations already.
  loader: async ({ params: { id }, parentMatchPromise }) => {
    const { loaderData } = await parentMatchPromise
    const location = loaderData?.locations.find((each) => each.id === id)
    if (!location) {
      throw notFound()
    }
    return location.name
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData ?? "Location"} | Better Booking` }] }),
  component: LocationPage
})

function LocationPage() {
  const { id } = Route.useParams()
  const location = useViewer().locations.find((each) => each.id === id)
  const now = useNow()
  const today = useTodaysEvents(location ? [location] : [], now)
  const usesOf = useRoomUses(now)
  if (!location) {
    return null
  }
  const { rooms, schedule } = location
  const day = today.state === "ready" ? placeDay(location, today.events, now) : null
  const ahead = today.events.filter(
    ({ endTime, resourceIds }) => new Date(endTime) > now && rooms.some((room) => resourceIds.includes(room.id))
  )
  return (
    <>
      <LocationHeader location={location} />
      <OpenNotice hours={schedule} now={now} />
      <div className="columns location-columns">
        <div className="stack location-main">
          <section className="stack gap-4">
            <div className="row">
              <div className="grow">
                <h2 className="section-heading">Rooms</h2>
                <p className="muted">
                  {rooms.length
                    ? "Each holds one thing at a time"
                    : "Classes and lessons can’t be held here without one"}
                </p>
              </div>
            </div>
            {rooms.length > 0 && (
              <ul className="room-cards">
                {rooms.map((room, index) => (
                  <RoomCard
                    key={room.id}
                    locationId={id}
                    room={room}
                    today={day?.rooms[index]}
                    uses={usesOf(room.id)}
                  />
                ))}
              </ul>
            )}
          </section>
          {today.state === "error" && <LoadError of={today} />}
          {day && <StillToCome location={location} events={ahead} />}
        </div>
        <div id="hours">
          <HoursCard hours={schedule} now={now} />
        </div>
      </div>
    </>
  )
}
