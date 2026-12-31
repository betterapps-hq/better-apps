import { Button, FieldError } from "@buildkitgg/shadcn"
import { useEventListener, useMediaQuery, useMergedRef } from "@mantine/hooks"
import { CameraIcon, ImageIcon, ImagePlusIcon, Trash2Icon } from "lucide-react"
import { usePhotoPicker, type PhotoPickerProps } from "./usePhotoPicker"

/** A place's photo: somewhere to drop one, and then the photo with what changes it. */
export function PhotoField(props: PhotoPickerProps) {
  const { value, onChange } = props
  const { error, isUploading, open, pick } = usePhotoPicker(props)
  // Nobody drops files with a finger, and a phone offers its camera when it's asked for a photo.
  const isTouch = useMediaQuery("(pointer: coarse)", false)
  const Mark = isTouch ? CameraIcon : ImagePlusIcon
  // Without this the browser would leave the page to open the photo.
  const dragging = useEventListener("dragover", (event) => event.preventDefault())
  const dropping = useEventListener("drop", (event) => {
    event.preventDefault()
    const file = event.dataTransfer?.files[0]
    if (file) {
      void pick(file)
    }
  })
  const area = useMergedRef(dragging, dropping)
  return (
    <div className="stack gap-3">
      <fieldset ref={area} className="photo-field">
        <legend className="visually-hidden">Photo</legend>
        {value ? (
          <>
            <img src={value.url} alt="" />
            <div className="row photo-actions">
              <Button variant="outline" onClick={open}>
                <ImageIcon />
                Change photo
              </Button>
              <Button variant="outline" size="icon" aria-label="Remove the photo" onClick={() => onChange(() => null)}>
                <Trash2Icon />
              </Button>
            </div>
          </>
        ) : (
          <button type="button" className="photo-drop" onClick={open}>
            <span className="photo-mark">
              <Mark aria-hidden="true" />
            </span>
            <strong>Add a photo</strong>
            <span className="muted">
              {isTouch ? "Take one or choose one" : "Drop one here or choose a file"}, up to 10 MB
            </span>
          </button>
        )}
        <output className="photo-progress">{isUploading && "Uploading"}</output>
      </fieldset>
      {error && <FieldError role="alert">{error}</FieldError>}
    </div>
  )
}
