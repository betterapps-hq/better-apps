import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, stretch, takenBy } from "../../test/rooms"
import { chooseRoom, isShared, planRooms, roomSettings, type RoomChoice } from "./roomPlan"

const annex = buildingCalled("The Annex", { rooms: { Hall: 16, "Drum room": 4 } })
const hollis = buildingCalled("Hollis Street", { rooms: { Studio: 12, "Piano room": 3 } })
const rooms = [...hollis.placed, ...annex.placed]
/** Three Tuesdays from half past five. */
const dates = ["2027-01-12", "2027-01-19", "2027-01-26"].map((day) => ({
  day,
  ...stretch(`${day}T17:30`, `${day}T18:30`)
}))
const busyTimes = [
  takenBy("Samba band", "Hall", "2027-01-12T17:00", "2027-01-12T18:00"),
  takenBy("Samba band", "Hall", "2027-01-19T17:00", "2027-01-19T18:00"),
  takenBy("Choir", "Studio", "2027-01-19T18:00", "2027-01-19T19:00")
]
const plan = (choice: RoomChoice, seats = 10) => planRooms({ dates, choice, rooms, seats, busyTimes })
const roomsOf = ({ dates: planned }: ReturnType<typeof plan>) => planned.map(({ room }) => room?.name)

describe("the rooms of a class", () => {
  it("say on which dates each is free, also the small ones", () => {
    const { options } = plan(chooseRoom(""))
    expect(
      options.map(({ room, dates: reasons }) => [room.name, reasons.map((reason) => reason?.words ?? "")])
    ).toEqual([
      ["Studio", ["", "Choir, 6:00 to 7:00 PM", ""]],
      ["Piano room", ["", "", ""]],
      ["Hall", ["Samba band, 5:00 to 6:00 PM", "Samba band, 5:00 to 6:00 PM", ""]],
      ["Drum room", ["", "", ""]]
    ])
  })

  it("leave the dates that clash open, and offer the room that’s free on the most of them", () => {
    const { open, offer, dates: planned } = plan(chooseRoom("Hall"))
    expect(open).toEqual([dates[0], dates[1]])
    expect(planned.map(({ isOpen }) => isOpen)).toEqual([true, true, false])
    // The Piano room is free on both, and ten people don't fit in it.
    expect(offer).toMatchObject({ room: { name: "Studio" }, dates: 1 })
  })

  it("offer one in the same building first when it’s as good", () => {
    expect(plan(chooseRoom("Hall"), 3).offer).toMatchObject({ room: { name: "Drum room" }, dates: 2 })
  })

  it("put only the dates that clash in the other rooms, in the order they were picked", () => {
    const shared = plan({ picked: "Hall", others: ["Studio"], kept: [] })
    expect(roomsOf(shared)).toEqual(["Studio", "Hall", "Hall"])
    expect(shared.open).toEqual([dates[1]])
    expect(isShared(shared)).toBe(true)
    const settled = plan({ picked: "Hall", others: ["Studio", "Drum room"], kept: [] }, 4)
    expect(roomsOf(settled)).toEqual(["Studio", "Drum room", "Hall"])
    expect(settled.open).toEqual([])
  })

  it("stay as they are where the host said so, until that date moves", () => {
    const kept = { picked: "Hall", others: [], kept: dates.slice(0, 2).map(({ start }) => start.toISOString()) }
    const settled = plan(kept)
    expect(roomsOf(settled)).toEqual(["Hall", "Hall", "Hall"])
    expect(settled.open).toEqual([])
    expect(isShared(settled)).toBe(false)
    const later = dates.map((date) => ({ ...date, start: new Date(+date.start + 60_000) }))
    expect(planRooms({ dates: later, choice: kept, rooms, seats: 10, busyTimes }).open).toHaveLength(2)
  })

  it("are saved as the one with the most dates, and the others by date", () => {
    const choice = { picked: "Hall", others: ["Drum room"], kept: [] }
    expect(roomSettings(plan(choice, 4))).toEqual({
      roomId: "Drum room",
      resourcesByDate: [{ date: "2027-01-26", resourceIds: ["Hall"] }],
      allowConflicts: false
    })
    // The picked one is the class's own when they're even.
    expect(roomSettings(planRooms({ dates: dates.slice(1), choice, rooms, seats: 4, busyTimes }))).toEqual({
      roomId: "Hall",
      resourcesByDate: [{ date: "2027-01-19", resourceIds: ["Drum room"] }],
      allowConflicts: false
    })
  })

  it("are saved over what’s in the way only once the host said so", () => {
    const kept = [dates[0]!.start.toISOString()]
    expect(roomSettings(plan({ picked: "Hall", others: [], kept }))).toMatchObject({ allowConflicts: true })
    expect(roomSettings(plan(chooseRoom("Hall")))).toEqual({
      roomId: "Hall",
      resourcesByDate: [],
      allowConflicts: false
    })
    expect(roomSettings(plan(chooseRoom("elsewhere")))).toEqual({
      roomId: undefined,
      resourcesByDate: [],
      allowConflicts: false
    })
  })

  it("aren’t needed somewhere else, or for a class without dates", () => {
    const elsewhere = plan(chooseRoom("elsewhere"))
    expect(elsewhere).toMatchObject({ picked: null, open: [], offer: null })
    expect(roomsOf(elsewhere)).toEqual([undefined, undefined, undefined])
    expect(planRooms({ dates: [], choice: chooseRoom("Hall"), rooms, seats: 1, busyTimes: [] })).toMatchObject({
      picked: { name: "Hall" },
      dates: [],
      open: [],
      offer: null
    })
  })
})
