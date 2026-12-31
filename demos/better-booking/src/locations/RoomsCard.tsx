import { Button, Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { useRef } from "react"
import { flushSync } from "react-dom"
import { checkCount, checkGiven } from "../forms/checks"
import { withForm } from "../forms/useAppForm"
import { newLocation, newRoom } from "./locationForm"
import { RoomPhotoButton } from "./RoomPhotoButton"

/** A new building's rooms, a line for each. */
export const RoomsCard = withForm({
  defaultValues: newLocation(),
  render: function RoomsCard({ form }) {
    const list = useRef<HTMLUListElement>(null)
    const more = useRef<HTMLButtonElement>(null)
    return (
      <Card>
        <CardHeader>
          <h2>Rooms</h2>
          <CardDescription>Each holds one lesson, class or session at a time</CardDescription>
        </CardHeader>
        <CardContent className="stack gap-4">
          <form.Field name="rooms" mode="array">
            {({ state: { value: rooms }, pushValue, removeValue }) => (
              <>
                <ul ref={list} className="stack gap-4">
                  {rooms.map(({ key }, index) => (
                    <li key={key} className="room-line">
                      {/* The list itself only shows again when a room is added or goes. */}
                      <form.Subscribe selector={({ values }) => values.rooms[index]?.name.trim()}>
                        {(name) => {
                          const room = name || (rooms.length > 1 ? `room ${index + 1}` : "the room")
                          return (
                            <>
                              <form.Field name={`rooms[${index}].photo`}>
                                {({ state: { value }, handleChange }) => (
                                  <RoomPhotoButton room={room} value={value} onChange={handleChange} />
                                )}
                              </form.Field>
                              <InputField
                                form={form}
                                name={`rooms[${index}].name`}
                                label={rooms.length > 1 ? `Name of room ${index + 1}` : "Name of the room"}
                                placeholder="Hall"
                                required
                                validators={{ onSubmit: checkGiven("Enter a name.") }}
                                maxLength={60}
                                fieldProps={{ className: "room-name" }}
                              />
                              <div className="row room-people">
                                <span className="muted">Fits</span>
                                <InputField
                                  form={form}
                                  name={`rooms[${index}].people`}
                                  label={`How many people fit in ${room}`}
                                  hint="people"
                                  type="number"
                                  min={1}
                                  max={1000}
                                  required
                                  validators={{ onSubmit: checkGiven("Enter a number.", checkCount(1000)) }}
                                />
                              </div>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove ${room}`}
                                onClick={() => {
                                  // The line goes, and the keyboard needs somewhere to be.
                                  more.current?.focus()
                                  removeValue(index)
                                }}
                              >
                                <Trash2Icon />
                              </Button>
                            </>
                          )
                        }}
                      </form.Subscribe>
                    </li>
                  ))}
                </ul>
                <div>
                  <Button
                    ref={more}
                    variant="outline"
                    onClick={() => {
                      flushSync(() => pushValue(newRoom()))
                      list.current?.querySelector<HTMLInputElement>("li:last-child .room-name input")?.focus()
                    }}
                  >
                    <PlusIcon />
                    {rooms.length ? "Add another room" : "Add a room"}
                  </Button>
                </div>
              </>
            )}
          </form.Field>
        </CardContent>
      </Card>
    )
  }
})
