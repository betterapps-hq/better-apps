import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import drumRoom from "../demo/photos/drum-room.webp"
import studio from "../demo/photos/studio.webp"
import annex from "../demo/photos/the-annex.webp"

interface NoLocationsProps {
  /** Whether whoever looks can add the first one. */
  canAdd: boolean
}

/** What the page has before there are any locations. */
export function NoLocations({ canAdd }: NoLocationsProps) {
  return (
    <section className="no-locations">
      <div className="photo-stack" aria-hidden="true">
        {[studio, drumRoom, annex].map((photo) => (
          <img key={photo} src={photo} alt="" />
        ))}
      </div>
      <h2>{canAdd ? "Add the places you teach" : "No locations yet"}</h2>
      <p className="muted">
        {canAdd
          ? "Give each one its opening hours and rooms. We’ll tell you before two classes end up in the same room."
          : "Owners and admins can add the places you teach, with their opening hours and rooms."}
      </p>
      {canAdd && (
        <Button nativeButton={false} render={<Link to="/locations/new" />}>
          <PlusIcon />
          Add location
        </Button>
      )}
    </section>
  )
}
