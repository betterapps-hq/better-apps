import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { useNow } from "../../lib/useNow"
import { LocationCard } from "../../locations/LocationCard"
import { NoLocations } from "../../locations/NoLocations"
import { useTodaysEvents } from "../../locations/useTodaysEvents"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/locations/")({
  head: () => ({ meta: [{ title: "Locations | Better Booking" }] }),
  component: LocationsPage
})

function LocationsPage() {
  const { locations, isManager } = useViewer()
  const now = useNow()
  const today = useTodaysEvents(locations, now)
  return (
    <>
      <PageHeader title="Locations" about="Where you teach, when each place is open, and its rooms">
        {isManager && locations.length > 0 && (
          <Button nativeButton={false} render={<Link to="/locations/new" />}>
            <PlusIcon />
            Add location
          </Button>
        )}
      </PageHeader>
      {today.state === "error" && <LoadError of={today} />}
      {locations.length ? (
        <ul className="location-cards">
          {locations.map((location) => (
            <LocationCard
              key={location.id}
              location={location}
              events={today.state === "ready" ? today.events : null}
              now={now}
            />
          ))}
        </ul>
      ) : (
        <NoLocations canAdd={isManager} />
      )}
    </>
  )
}
