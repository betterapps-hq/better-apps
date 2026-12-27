import { useAttachmentsClient } from "@better-apps/attachments/react"
import { useBetterApps } from "@better-apps/react"
import { Button, DialogFooter } from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import type { BetterAppsClient } from "better-apps/client"
import { Trash2Icon } from "lucide-react"
import { useState } from "react"
import type { App } from "../appTypes"
import { Panel } from "../components/Panel"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { useAction } from "../lib/useAction"
import type { Location } from "../server/locations"
import { placeFormOf } from "./locationForm"
import { PhotoField } from "./PhotoField"
import { savePhoto } from "./photos"
import { locationType } from "./photoTypes"
import { PlaceFields, placeFields } from "./PlaceFields"

interface LocationDialogProps {
  location: Location
  onRemove: () => void
  onClose: () => void
}

/** Changes what a building is called, where it is and its photo. */
export function LocationDialog({ location, onRemove, onClose }: LocationDialogProps) {
  const client = useBetterApps<BetterAppsClient<App>>()
  const attachments = useAttachmentsClient<App>()
  const router = useRouter()
  const { writeError, run } = useAction()
  // As it was when this opened. The page around it can read the location again meanwhile.
  const [before] = useState(() => placeFormOf(location))
  const { id } = location

  const form = useAppForm({
    defaultValues: before,
    onSubmit: async ({ value: { photo, ...place } }) => {
      const isSaved = await run(async () => {
        await client.locations.update({ locationId: id, ...place })
        await savePhoto(
          attachments,
          { subjectType: locationType, subjectId: id },
          { saved: before.photo, value: photo }
        )
        announce("Changes saved")
      })
      // Also when only the photo was refused, since the rest is saved by then.
      await router.invalidate()
      if (isSaved) {
        onClose()
      }
    }
  })

  return (
    <Panel title="Edit location" size="wide" onClose={onClose}>
      <form.AppForm>
        <form.Form className="stack gap-6">
          <form.Field name="photo">
            {({ state: { value }, handleChange }) => (
              <PhotoField subjectType={locationType} value={value} onChange={handleChange} />
            )}
          </form.Field>
          <PlaceFields form={form} fields={placeFields} />
          <form.Refusal error={writeError} />
          <DialogFooter>
            <Button variant="ghost" className="panel-start" onClick={onRemove}>
              <Trash2Icon />
              Remove location
            </Button>
            <Button variant="outline" className="panel-cancel" onClick={onClose}>
              Cancel
            </Button>
            <form.Submit busy="Saving">Save</form.Submit>
          </DialogFooter>
        </form.Form>
      </form.AppForm>
    </Panel>
  )
}
