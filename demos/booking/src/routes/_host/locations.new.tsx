import { useAttachmentsClient } from "@better-apps/attachments/react"
import { useBetterApps } from "@better-apps/react"
import { Button, Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import type { BetterAppsClient } from "better-apps/client"
import type { App } from "../../appTypes"
import { WeekHours } from "../../availability/WeekHours"
import { PageHeader } from "../../components/PageHeader"
import { useAppForm } from "../../forms/useAppForm"
import { announce } from "../../lib/announce"
import { useAction } from "../../lib/useAction"
import { newLocation } from "../../locations/locationForm"
import { PhotoField } from "../../locations/PhotoField"
import { savePhoto, type PhotoValue } from "../../locations/photos"
import { locationType, roomType, type PlaceType } from "../../locations/photoTypes"
import { PlaceFields, placeFields } from "../../locations/PlaceFields"
import { RoomsCard } from "../../locations/RoomsCard"
import { useHostTimeZone } from "../../timeZones/useHostTimeZone"
import { alerts } from "../../ui"

export const Route = createFileRoute("/_host/locations/new")({
  head: () => ({ meta: [{ title: "New location | Better Booking" }] }),
  component: NewLocationPage
})

function NewLocationPage() {
  const client = useBetterApps<BetterAppsClient<App>>()
  const attachments = useAttachmentsClient<App>()
  const timeZone = useHostTimeZone()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const { writeError, run } = useAction()

  const form = useAppForm({
    defaultValues: newLocation(),
    onSubmit: async ({ value: { photo, rooms, ...place } }) => {
      let made: { locationId: string; roomIds: string[] } | undefined
      await run(async () => {
        made = await client.locations.add({
          ...place,
          timeZone,
          rooms: rooms.map(({ name, people }) => ({ name, people: Number(people) }))
        })
      })
      if (!made) {
        return
      }
      const { locationId: id, roomIds } = made
      const photos: [PlaceType, string, PhotoValue][] = [
        [locationType, id, photo],
        ...rooms.map((room, index): [PlaceType, string, PhotoValue] => [roomType, roomIds[index]!, room.photo])
      ]
      const saved = await Promise.allSettled(
        photos.map(async ([subjectType, subjectId, value]) =>
          savePhoto(attachments, { subjectType, subjectId }, { saved: null, value })
        )
      )
      if (saved.some(({ status }) => status === "rejected")) {
        alerts.warning({
          id: "photos",
          title: `${place.name} is added, but not all of its photos are. Try them again here.`
        })
      } else {
        announce(`${place.name} is added`)
      }
      await router.invalidate()
      await navigate({ to: "/locations/$id", params: { id } })
    }
  })

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader title="New location">
          <Button variant="ghost" nativeButton={false} render={<Link to="/locations" />}>
            Cancel
          </Button>
          <form.Submit>Add location</form.Submit>
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns location-form-columns">
          <div className="stack gap-6">
            <Card>
              <CardHeader>
                <h2>The place</h2>
              </CardHeader>
              <CardContent className="stack gap-6">
                <PlaceFields form={form} fields={placeFields} />
              </CardContent>
            </Card>
            <RoomsCard form={form} />
          </div>
          <div className="stack gap-6">
            <form.Field name="photo">
              {({ state: { value }, handleChange }) => (
                <PhotoField subjectType={locationType} value={value} onChange={handleChange} />
              )}
            </form.Field>
            <Card>
              <CardHeader>
                <h2>Opening hours</h2>
                <CardDescription>Its rooms can’t be booked outside these</CardDescription>
              </CardHeader>
              <CardContent>
                <form.Field name="hours">
                  {({ state: { value }, handleChange }) => (
                    <WeekHours hours={value} onChange={handleChange} isPlace canSplit={false} />
                  )}
                </form.Field>
              </CardContent>
            </Card>
          </div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
