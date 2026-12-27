import { Building2Icon, DoorOpenIcon } from "lucide-react"
import type { Photo } from "../server/locations"

interface PlacePhotoProps {
  photo: Pick<Photo, "url"> | null
  kind: "location" | "room"
  className?: string
}

/** A photo of a building or a room, or a plain mark before it has one. The place's name always stands beside it. */
export function PlacePhoto({ photo, kind, className = "" }: PlacePhotoProps) {
  const Icon = kind === "location" ? Building2Icon : DoorOpenIcon
  return (
    <span className={`place-photo ${className}`}>
      {photo ? <img src={photo.url} alt="" loading="lazy" decoding="async" /> : <Icon aria-hidden="true" />}
    </span>
  )
}
