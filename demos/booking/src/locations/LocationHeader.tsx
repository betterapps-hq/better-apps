import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon, MapIcon, MapPinIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { Location } from "../server/locations"
import { mapsAddress } from "./mapsAddress"
import { PlacePhoto } from "./PlacePhoto"

interface LocationHeaderProps {
  location: Location
  /** What else there is to do with it. */
  children?: ReactNode
}

/** A building's name and address over its photo. */
export function LocationHeader({ location: { name, address, directions, photo }, children }: LocationHeaderProps) {
  const where = [address, directions].filter(Boolean).join(". ")
  return (
    <header className="location-header" data-photo={photo ? true : undefined}>
      <PlacePhoto photo={photo} kind="location" />
      <Button
        variant="outline"
        className="location-back"
        nativeButton={false}
        render={<Link to="/locations" aria-label="Locations" />}
      >
        <ChevronLeftIcon />
        <span>Locations</span>
      </Button>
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
        <div className="row">
          {address && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={mapsAddress(address)} target="_blank" rel="noreferrer" aria-label="Open in Maps" />}
            >
              <MapIcon />
              Open in Maps
            </Button>
          )}
          {children}
        </div>
      </div>
    </header>
  )
}
