import { FieldError } from "@buildkitgg/shadcn"
import { ImagePlusIcon } from "lucide-react"
import { usePhotoPicker, type PhotoPickerProps } from "./usePhotoPicker"

interface RoomPhotoButtonProps extends Omit<PhotoPickerProps, "subjectType"> {
  /** Such as "Hall", or "this room" before it has a name. */
  room: string
}

/** A room's photo in a line of the form, which picks one or another one. */
export function RoomPhotoButton({ room, ...props }: RoomPhotoButtonProps) {
  const { value } = props
  const { error, isUploading, open } = usePhotoPicker({ subjectType: "booking.room", ...props })
  return (
    <>
      <button
        type="button"
        className="room-photo-button"
        aria-label={value ? `Change the photo of ${room}` : `Add a photo of ${room}`}
        aria-busy={isUploading}
        onClick={open}
      >
        {value ? <img src={value.url} alt="" /> : <ImagePlusIcon aria-hidden="true" />}
      </button>
      {error && <FieldError role="alert">{error}</FieldError>}
    </>
  )
}
