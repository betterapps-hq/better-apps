import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link, useRouter } from "@tanstack/react-router"
import { ChevronLeftIcon, EllipsisIcon, MapIcon, MapPinIcon, PencilIcon } from "lucide-react"
import { useState } from "react"
import type { Location } from "../server/locations"
import { useViewer } from "../session/useViewer"
import { LocationDialog } from "./LocationDialog"
import { mapsAddress } from "./mapsAddress"
import { PlacePhoto } from "./PlacePhoto"
import { useRemoval } from "./useRemoval"

/** A building's name and address over its photo, with what there is to do with it. On a phone that's in a menu. */
export function LocationHeader({ location }: { location: Location }) {
  const { id, name, address, directions, photo } = location
  const { isManager } = useViewer()
  const router = useRouter()
  const [isEditing, setEditing] = useState(false)
  const removal = useRemoval({
    name,
    locationId: id,
    description: "Its rooms, hours and photos go too. What was in it before stays on the calendar, without a room.",
    inUse: "Give these a room in another building first, and then you can remove it.",
    remove: async ({ locations }) => locations.remove({ locationId: id }),
    onRemoved: async () => {
      // This page goes with it.
      await router.navigate({ to: "/locations" })
      await router.invalidate()
    }
  })
  const where = [address, directions].filter(Boolean).join(". ")
  const inMaps = <a href={mapsAddress(address)} target="_blank" rel="noreferrer" aria-label="Open in Maps" />
  return (
    <header className="location-header" data-photo={photo ? true : undefined}>
      <PlacePhoto photo={photo} kind="location" />
      <div className="row location-header-top">
        <Button variant="outline" nativeButton={false} render={<Link to="/locations" aria-label="Locations" />}>
          <ChevronLeftIcon />
          <span>Locations</span>
        </Button>
        {(address || isManager) && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" className="location-more" aria-label={`More for ${name}`} />}
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {isManager && (
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <PencilIcon />
                  Edit location
                </DropdownMenuItem>
              )}
              {address && (
                <DropdownMenuItem render={inMaps}>
                  <MapIcon />
                  Open in Maps
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="location-header-line">
        <div className="grow">
          <h1>{name}</h1>
          {where && (
            <p>
              <MapPinIcon aria-hidden="true" />
              {where}
            </p>
          )}
        </div>
        <div className="row location-header-actions">
          {address && (
            <Button variant="outline" nativeButton={false} render={inMaps}>
              <MapIcon />
              Open in Maps
            </Button>
          )}
          {isManager && (
            <Button variant="outline" aria-label="Edit location" onClick={() => setEditing(true)}>
              <PencilIcon />
              Edit
            </Button>
          )}
        </div>
      </div>
      {isEditing && (
        <LocationDialog
          location={location}
          onRemove={() => {
            setEditing(false)
            void removal.start()
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {removal.dialog}
    </header>
  )
}
