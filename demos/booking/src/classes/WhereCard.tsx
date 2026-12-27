import { Card, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { format } from "date-fns"
import { StatusBadge } from "../components/StatusBadge"
import { withForm } from "../forms/useAppForm"
import { inZone } from "../lib/dates"
import { count } from "../lib/words"
import { isPublicIn } from "../locations/roomChoice"
import { RoomPicker } from "../locations/RoomPicker"
import type { Stretch } from "../locations/roomUse"
import { valuesOf } from "./classForm"
import { chooseRoom, isShared, type RoomOption, type RoomPlan } from "./roomPlan"

/** The most dates that a room shows one by one. */
const datesShown = 14

/** Where a class is: one of the rooms, with the dates each one is free, or somewhere else. */
export const WhereCard = withForm({
  defaultValues: valuesOf(null, ""),
  props: { plan: null as unknown as RoomPlan & { isReady: boolean }, dates: [] as readonly Stretch[], timeZone: "" },
  render: function WhereCard({ form, plan, dates, timeZone }) {
    const { options, isReady } = plan
    const somewhere = (
      <form.AppField name="location">
        {({ Text }) => <Text label="Where" placeholder="A video call, or 18 Hollis Street" maxLength={200} />}
      </form.AppField>
    )
    const describe = (option: RoomOption) => {
      const free = option.dates.filter((reason) => !reason).length
      const uses = plan.dates.filter(({ room, isOpen }) => room === option.room && !isOpen).length
      const isUsed = isShared(plan) && uses > 0
      return {
        isUsed,
        status: isReady && dates.length > 0 && (
          <StatusBadge tone={isUsed || free === dates.length ? "brand" : "warning"}>
            {isUsed ? count(uses, "date") : describeFree(free, dates.length)}
          </StatusBadge>
        ),
        about: isReady && <RoomDates option={option} plan={isUsed ? plan : null} dates={dates} timeZone={timeZone} />
      }
    }
    return (
      <Card>
        <form.Subscribe selector={({ values: { room, capacity } }) => ({ room, seats: Number(capacity) })}>
          {({ room, seats }) => (
            <>
              <CardHeader>
                <h2>{options.length ? "Room" : "Where"}</h2>
                {options.length > 0 && (
                  <CardDescription>
                    {seats ? `Rooms with space for ${seats}` : "Your rooms"}, and the dates each one is free
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="stack gap-6">
                {options.length > 0 ? (
                  <RoomPicker
                    label="Room"
                    value={room.picked}
                    onChange={(next) => {
                      form.setFieldValue("room", chooseRoom(next))
                      form.setFieldValue("isLocationPublic", (isPublic) => isPublicIn(next, room.picked, isPublic))
                    }}
                    rooms={options.map((option) => option.room).filter(({ people }) => people >= seats)}
                    tooSmall={{
                      rooms: options.map((option) => option.room).filter(({ people }) => people < seats),
                      words: count(seats, "seat")
                    }}
                    somewhereElse={somewhere}
                  >
                    {({ id }) => describe(options.find((option) => option.room.id === id)!)}
                  </RoomPicker>
                ) : (
                  somewhere
                )}
                {(options.length === 0 || room.picked !== "") && (
                  <form.AppField name="isLocationPublic">
                    {({ OnOff }) => (
                      <OnOff
                        title="Show where on the booking page"
                        about="When it’s off, people see it once they’ve signed up."
                      />
                    )}
                  </form.AppField>
                )}
              </CardContent>
            </>
          )}
        </form.Subscribe>
      </Card>
    )
  }
})

function describeFree(free: number, dates: number): string {
  if (dates === 1) {
    return free ? "Free" : "Not free"
  }
  if (free === dates) {
    return `Free on all ${dates} dates`
  }
  return free ? `Free on ${free} of ${dates} dates` : "Not free on any date"
}

interface RoomDatesProps {
  option: RoomOption
  /** Which of the dates are in this room, once several rooms share them. */
  plan: RoomPlan | null
  dates: readonly Stretch[]
  timeZone: string
}

const dateWords = { used: "in this room", off: "in another room", closed: "closed", taken: "taken", free: "free" }

/** Each date with whether a room is free then, or once several rooms share them, whether it's in this one. */
function RoomDates({ option: { room, dates: reasons }, plan, dates, timeZone }: RoomDatesProps) {
  const lookOf = (index: number) => {
    const planned = plan?.dates[index]
    if (planned && !planned.isOpen) {
      return planned.room === room ? "used" : "off"
    }
    const reason = reasons[index]
    if (!reason) {
      return "free"
    }
    return reason.isClosed ? "closed" : "taken"
  }
  return (
    <ul className="room-dates" aria-label={`Dates in ${room.name}`}>
      {dates.slice(0, datesShown).map(({ start }, index) => (
        <li key={start.getTime()} data-look={lookOf(index)}>
          {format(inZone(start, timeZone), "MMM d")}
          <span className="visually-hidden">, {dateWords[lookOf(index)]}</span>
        </li>
      ))}
      {dates.length > datesShown && <li data-look="more">{dates.length - datesShown} more</li>}
    </ul>
  )
}
