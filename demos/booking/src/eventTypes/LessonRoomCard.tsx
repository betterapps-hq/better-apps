import { Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { withFieldGroup } from "../forms/useAppForm"
import { useNow } from "../lib/useNow"
import { isPublicIn } from "../locations/roomChoice"
import { RoomPicker } from "../locations/RoomPicker"
import { useLocations } from "../locations/useLocations"
import { useRoomUses } from "../locations/useRoomUses"

/** Which of a form's values say where a lesson is. */
export const whereFields = {
  place: "place",
  location: "location",
  isLocationPublic: "isLocationPublic"
} as const

/** Where a lesson is given: one of the rooms, or somewhere else. */
export const LessonRoomCard = withFieldGroup({
  defaultValues: { place: "", location: "", isLocationPublic: false },
  props: { isDisabled: false },
  render: function LessonRoomCard({ group, isDisabled }) {
    const { rooms } = useLocations()
    const usesOf = useRoomUses(useNow())
    const somewhere = (
      <group.AppField name="location">
        {({ Text }) => (
          <Text label="Where" placeholder="A video call, or 18 Hollis Street" maxLength={200} disabled={isDisabled} />
        )}
      </group.AppField>
    )
    return (
      <Card>
        <CardHeader>
          <h2>{rooms.length ? "Room" : "Where"}</h2>
          {rooms.length > 0 && <CardDescription>People can only book times when it’s free</CardDescription>}
        </CardHeader>
        <CardContent className="stack gap-6">
          {rooms.length > 0 ? (
            <group.Field name="place">
              {({ state: { value }, handleChange }) => (
                <RoomPicker
                  label="Room"
                  value={value}
                  onChange={(next) => {
                    handleChange(next)
                    group.setFieldValue("isLocationPublic", (isPublic) => isPublicIn(next, value, isPublic))
                  }}
                  rooms={rooms}
                  somewhereElse={somewhere}
                  isDisabled={isDisabled}
                >
                  {({ id }) => ({ about: <p className="muted">{usesOf(id).join(", ") || "Nothing here yet"}</p> })}
                </RoomPicker>
              )}
            </group.Field>
          ) : (
            somewhere
          )}
          <group.AppField name="isLocationPublic">
            {({ OnOff }) => (
              <OnOff
                title="Show where on the booking page"
                about="When it’s off, people see it once they’ve booked."
                isDisabled={isDisabled}
              />
            )}
          </group.AppField>
        </CardContent>
      </Card>
    )
  }
})
