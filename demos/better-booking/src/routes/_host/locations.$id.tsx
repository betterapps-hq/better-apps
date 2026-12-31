import { sortBy } from "@buildkitgg/typescript-utils"
import { createFileRoute, notFound } from "@tanstack/react-router"
import { LoadError } from "../../components/LoadError"
import { useNow } from "../../lib/useNow"
import { AddRoomButton } from "../../locations/AddRoomButton"
import { LocationHeader } from "../../locations/LocationHeader"
import { OpenNotice } from "../../locations/OpenNotice"
import { PlaceHours } from "../../locations/PlaceHours"
import { RoomCard } from "../../locations/RoomCard"
import { placeDay } from "../../locations/roomDay"
import { RoomMenu } from "../../locations/RoomMenu"
import { StillToCome } from "../../locations/StillToCome"
import { useRoomsToday } from "../../locations/useRoomsOn"
import { useRoomUses } from "../../locations/useRoomUses"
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
  const { locations, isManager } = useViewer()
  const location = locations.find((each) => each.id === id)
  const now = useNow()
  const today = useRoomsToday(location ? [location] : [], now)
  const usesOf = useRoomUses(now)
  if (!location) {
    return null
  }
  const { rooms, schedule } = location
  const day = today.isReady ? placeDay(location, today.busyTimes, now) : null
  const ahead = rooms
    .flatMap((room) => today.usesOf(room.id).map((use) => ({ room, use })))
    .filter(({ use }) => new Date(use.endTime) > now)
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
              {isManager && <AddRoomButton location={location} />}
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
                    menu={isManager && <RoomMenu location={location} room={room} />}
                  />
                ))}
              </ul>
            )}
          </section>
          <LoadError of={today.loading} />
          {day && <StillToCome location={location} ahead={sortBy(ahead, [({ use }) => use.startTime])} />}
        </div>
        <div id="hours">
          <PlaceHours schedule={schedule} now={now} />
        </div>
      </div>
    </>
  )
}
