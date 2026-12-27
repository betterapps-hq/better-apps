import { useAttachmentsClient } from "@better-apps/attachments/react"
import { useBetterApps } from "@better-apps/react"
import { Button, DialogFooter, Field, FieldLabel, Input } from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import type { BetterAppsClient } from "better-apps/client"
import { useId, useRef, useState } from "react"
import type { App } from "../appTypes"
import { Panel } from "../components/Panel"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { useAction } from "../lib/useAction"
import type { Location, Room } from "../server/locations"
import { alerts } from "../ui"
import { roomFormOf } from "./locationForm"
import { PhotoField } from "./PhotoField"
import { savePhoto } from "./photos"
import { roomType } from "./photoTypes"

interface RoomDialogProps {
  location: Pick<Location, "id" | "name">
  /** The room to change, or `null` to add one. */
  room: Room | null
  onClose: () => void
}

/** Adds a room to a building, or changes one. */
export function RoomDialog({ location, room, onClose }: RoomDialogProps) {
  const client = useBetterApps<BetterAppsClient<App>>()
  const attachments = useAttachmentsClient<App>()
  const router = useRouter()
  const { writeError, run } = useAction()
  // As it was when this opened. The page around it can read the room again meanwhile.
  const [before] = useState(() => roomFormOf(room))
  const nameField = useRef<HTMLInputElement>(null)
  const id = useId()

  const form = useAppForm({
    defaultValues: before,
    onSubmit: async ({ value: { name, people, photo } }) => {
      const values = { name, people: Number(people) }
      const savePhotoOf = async (roomId: string) =>
        savePhoto(attachments, { subjectType: roomType, subjectId: roomId }, { saved: before.photo, value: photo })

      const isSaved = await run(async () => {
        if (room) {
          await client.locations.updateRoom({ roomId: room.id, ...values })
          await savePhotoOf(room.id)
          announce("Changes saved")
          return
        }
        const { roomId } = await client.locations.addRoom({ locationId: location.id, ...values })
        try {
          await savePhotoOf(roomId)
          announce(`${name} is added`)
        } catch {
          // The room is there, so adding it again would make another one.
          alerts.warning({ id: "photos", title: `${name} is added, but its photo isn’t. Edit the room to try again.` })
        }
      })
      // Also when only the photo was refused, since the rest is saved by then.
      await router.invalidate()
      if (isSaved) {
        onClose()
      }
    }
  })

  return (
    <Panel
      title={room ? "Edit room" : "Add a room"}
      about={`At ${location.name}${room ? "" : ". It’s open whenever the building is."}`}
      initialFocus={nameField}
      onClose={onClose}
    >
      <form.AppForm>
        <form.Form className="stack gap-6">
          <form.Field name="photo">
            {({ state: { value }, handleChange }) => (
              <PhotoField subjectType={roomType} value={value} onChange={handleChange} />
            )}
          </form.Field>
          <form.AppField name="name">
            {({ Text }) => <Text ref={nameField} label="Name" placeholder="Hall" required maxLength={60} />}
          </form.AppField>
          <form.Field name="people">
            {({ state: { value }, handleChange }) => (
              <Field>
                <FieldLabel htmlFor={id}>How many people fit</FieldLabel>
                <div className="row room-fits">
                  <Input
                    id={id}
                    type="number"
                    min={1}
                    max={1000}
                    required
                    aria-describedby={`${id}-about`}
                    value={value}
                    onChange={(event) => handleChange(event.target.value)}
                  />
                  <span id={`${id}-about`} className="muted">
                    people, not counting whoever teaches
                  </span>
                </div>
              </Field>
            )}
          </form.Field>
          <form.Refusal error={writeError} />
          <DialogFooter>
            <Button variant="outline" className="panel-cancel" onClick={onClose}>
              Cancel
            </Button>
            <form.Submit busy={room ? "Saving" : "Adding"}>{room ? "Save" : "Add room"}</form.Submit>
          </DialogFooter>
        </form.Form>
      </form.AppForm>
    </Panel>
  )
}
