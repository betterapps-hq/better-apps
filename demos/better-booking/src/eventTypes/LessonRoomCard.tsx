import { Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { InputField, SwitchField } from "@buildkitgg/shadcn-tanstack-form"
import { withForm } from "../forms/useAppForm"
import { useNow } from "../lib/useNow"
import { isPublicIn } from "../locations/roomChoice"
import { RoomPicker } from "../locations/RoomPicker"
import { useLocations } from "../locations/useLocations"
import { useRoomUses } from "../locations/useRoomUses"
import { valuesOf } from "./eventTypeValues"

/** Where a lesson is given: one of the rooms, or somewhere else. */
export const LessonRoomCard = withForm({
  defaultValues: valuesOf(null, ""),
  props: { isDisabled: false },
  render: function LessonRoomCard({ form, isDisabled }) {
    const { rooms } = useLocations()
    const usesOf = useRoomUses(useNow())
    const somewhere = (
      <InputField
        form={form}
        name="location"
        label="Where"
        placeholder="A video call, or 18 Hollis Street"
        maxLength={200}
        disabled={isDisabled}
      />
    )
    return (
      <Card>
        <CardHeader>
          <h2>{rooms.length ? "Room" : "Where"}</h2>
          {rooms.length > 0 && <CardDescription>People can only book times when it’s free</CardDescription>}
        </CardHeader>
        <CardContent className="stack gap-6">
          {rooms.length > 0 ? (
            <form.Field name="place">
              {({ state: { value }, handleChange }) => (
                <RoomPicker
                  label="Room"
                  value={value}
                  onChange={(next) => {
                    handleChange(next)
                    form.setFieldValue("isLocationPublic", (isPublic) => isPublicIn(next, value, isPublic))
                  }}
                  rooms={rooms}
                  somewhereElse={somewhere}
                  isDisabled={isDisabled}
                >
                  {({ id }) => ({ about: <p className="muted">{usesOf(id).join(", ") || "Nothing here yet"}</p> })}
                </RoomPicker>
              )}
            </form.Field>
          ) : (
            somewhere
          )}
          <SwitchField
            form={form}
            name="isLocationPublic"
            label="Show where on the booking page"
            hint="When it’s off, people see it once they’ve booked."
            disabled={isDisabled}
          />
        </CardContent>
      </Card>
    )
  }
})
