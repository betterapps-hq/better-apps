import { Link } from "@tanstack/react-router"
import { CheckIcon, Clock3Icon } from "lucide-react"
import { openNow } from "../locations/openingHours"
import { PlacePhoto } from "../locations/PlacePhoto"
import type { SiteLocation } from "./site.functions"

interface LocationPhotosProps {
  locations: readonly SiteLocation[]
  addresses: Readonly<Record<string, string>>
  /** The one that the page shows only what's at. */
  picked: SiteLocation | undefined
  now: Date
}

/** The buildings to come to. With several, each shows only what's there. */
export function LocationPhotos({ locations, addresses, picked, now }: LocationPhotosProps) {
  return (
    <ul className="site-locations" aria-label="Locations">
      {locations.map((location) => {
        const { id, name, photo, schedule } = location
        const isPicked = location === picked
        const { isOpen, words } = openNow(schedule, now)
        const content = (
          <>
            <PlacePhoto photo={photo} kind="location" />
            <span className="grow">
              <strong>{name}</strong>
              {addresses[id] && <span className="site-location-address">{addresses[id]}</span>}
            </span>
            <span className="open-badge" data-open={isOpen || undefined}>
              <Clock3Icon aria-hidden="true" />
              {words}
            </span>
            {isPicked && (
              <span className="site-location-check">
                <CheckIcon aria-hidden="true" />
              </span>
            )}
          </>
        )
        return (
          <li key={id}>
            {locations.length > 1 ? (
              <Link
                to="."
                className="site-location"
                search={(previous) => ({ ...previous, location: isPicked ? undefined : id })}
                replace
                resetScroll={false}
                aria-current={isPicked ? "true" : undefined}
              >
                {content}
              </Link>
            ) : (
              <div className="site-location">{content}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
