import { describe, expect, it } from "vite-plus/test"
import { refusalOf } from "../../test/refusals"
import { stopTheClock } from "../../test/stopTheClock"
import { at, openStudio, timeZone } from "../../test/studio"
import { locationType, roomType } from "../locations/photoTypes"

stopTheClock()

const guitar = { startTime: "2027-01-12T18:00", recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2" }

describe("locations", () => {
  it("lists each with its hours, and its rooms in the order they were added", async () => {
    const { app, as, addLocation, goTo } = await openStudio()
    const { locationId } = await addLocation()
    await goTo("2027-01-04T09:00")
    await addLocation({ name: "Hollis Street", rooms: [] })
    await app.api.locations.addRoom({ locationId, name: "Booth", people: 2 }, as("grace"))

    const { locations } = await app.api.locations.list(undefined, as("omar"))
    expect(locations.map(({ name }) => name)).toEqual(["The Annex", "Hollis Street"])
    const [annex] = locations
    expect(annex).toMatchObject({
      address: "4 Mill Lane, London N1 6BD",
      directions: "Through the teal double doors",
      photo: null,
      schedule: { timeZone, userId: null, hours: { SA: [["10:00", "18:00"]] } }
    })
    expect(annex!.rooms.map(({ name, people }) => `${name}: ${people}`)).toEqual([
      "Hall: 16",
      "Drum room: 4",
      "Booth: 2"
    ])
  })

  it("keeps each organization to its own", async () => {
    const { app, as, addLocation } = await openStudio()
    const { locationId, roomIds } = await addLocation()
    const { locations } = app.api
    const [alan, visitor] = [as("alan"), as(null)]
    expect(await locations.list(undefined, alan)).toEqual({ locations: [] })
    expect(await refusalOf(locations.list(undefined, visitor))).toBe("UNAUTHENTICATED")
    // Noor has an account and no organization.
    expect(await refusalOf(locations.list(undefined, as("noor")))).toBe("UNAUTHENTICATED")
    expect(await refusalOf(locations.remove({ locationId }, alan))).toBe("NOT_FOUND")
    expect(await refusalOf(locations.addRoom({ locationId, name: "Attic", people: 3 }, alan))).toBe("NOT_FOUND")
    expect(await refusalOf(locations.updateRoom({ roomId: roomIds[0]!, name: "Mine", people: 1 }, alan))).toBe(
      "NOT_FOUND"
    )
    expect(await refusalOf(locations.removeRoom({ roomId: "none" }, as("ada")))).toBe("NOT_FOUND")
  })

  it("lets only owners and admins change them", async () => {
    const { app, as, addLocation } = await openStudio()
    const { locationId, roomIds } = await addLocation()
    const { locations } = app.api
    const omar = as("omar")
    const place = { name: "Mine", address: "", directions: "" }
    const attempts = [
      locations.add({ ...place, timeZone, hours: {}, rooms: [] }, omar),
      locations.update({ locationId, ...place }, omar),
      locations.remove({ locationId }, omar),
      locations.addRoom({ locationId, name: "Attic", people: 3 }, omar),
      locations.updateRoom({ roomId: roomIds[0]!, name: "Attic", people: 3 }, omar),
      locations.removeRoom({ roomId: roomIds[0]! }, omar)
    ]
    expect(await Promise.all(attempts.map(refusalOf))).toEqual(attempts.map(() => "FORBIDDEN"))
  })

  it("changes a location and a room", async () => {
    const { app, as, addLocation } = await openStudio()
    const { locationId, roomIds } = await addLocation()
    const { locations } = app.api
    await locations.update({ locationId, name: "The Barn", address: "5 Mill Lane", directions: "" }, as("grace"))
    await locations.updateRoom({ roomId: roomIds[1]!, name: "Studio", people: 12 }, as("grace"))
    const [barn] = (await locations.list(undefined, as("ada"))).locations
    expect(barn).toMatchObject({ name: "The Barn", address: "5 Mill Lane", directions: "" })
    expect(barn!.rooms.map(({ name, people }) => `${name}: ${people}`)).toEqual(["Hall: 16", "Studio: 12"])
  })
})

describe("a room", () => {
  it("holds one thing at a time, and only while its building is open", async () => {
    const { addLocation, addClass } = await openStudio()
    const { roomIds } = await addLocation()
    const [hall, drums] = roomIds as [string, string]
    await addClass({ ...guitar, resourceIds: [hall] })
    expect(await refusalOf(addClass({ ...guitar, resourceIds: [hall] }, "omar"))).toBe("TAKEN")
    expect(await refusalOf(addClass({ ...guitar, resourceIds: [drums] }, "omar"))).toBeNull()
    // It closes at nine.
    const late = { startTime: "2027-01-13T20:30", recurrence: "FREQ=WEEKLY;COUNT=1", resourceIds: [hall] }
    expect(await refusalOf(addClass(late))).toBe("TAKEN")
  })

  it("is free while it’s open and nothing has it", async () => {
    const { scheduling, as, addLocation, addClass } = await openStudio()
    const { roomIds } = await addLocation()
    await addClass({ ...guitar, resourceIds: [roomIds[0]!] })
    const { slots } = await scheduling.getAvailability(
      { resourceIds: [roomIds[0]!], from: at("2027-01-12T00:00"), to: at("2027-01-13T00:00") },
      as("omar")
    )
    expect(slots.map(({ startTime, endTime }) => [startTime, endTime])).toEqual([
      [at("2027-01-12T10:00"), at("2027-01-12T18:00")],
      [at("2027-01-12T19:30"), at("2027-01-12T21:00")]
    ])
  })

  it("stays while something needs it", async () => {
    const { app, as, addLocation, addClass, goTo } = await openStudio()
    const { roomIds } = await addLocation()
    const [roomId] = roomIds as [string]
    await addClass({ ...guitar, resourceIds: [roomId] })
    const { locations } = app.api
    await expect(locations.removeRoom({ roomId }, as("ada"))).rejects.toThrow(
      "Hall is still in use. Give what’s in it another room first."
    )
    // Its last date is on January 19.
    await goTo("2027-01-20T09:00")
    await locations.removeRoom({ roomId }, as("ada"))
    const [annex] = (await locations.list(undefined, as("ada"))).locations
    expect(annex!.rooms.map(({ name }) => name)).toEqual(["Drum room"])
  })

  it("goes with its building, and so do the hours and the photos", async () => {
    const { app, as, scheduling, addLocation, addPhoto } = await openStudio()
    const { locationId, roomIds } = await addLocation()
    const [{ schedule } = { schedule: null }] = (await app.api.locations.list(undefined, as("ada"))).locations
    const photos = [await addPhoto(locationType, locationId), await addPhoto(roomType, roomIds[0]!)]
    await app.api.locations.remove({ locationId }, as("ada"))
    expect(await app.api.locations.list(undefined, as("ada"))).toEqual({ locations: [] })
    expect(await refusalOf(scheduling.getSchedule({ scheduleId: schedule!.id }))).toBe("NOT_FOUND")
    for (const fileId of photos) {
      expect(await refusalOf(app.api.attachments.getFile({ fileId }))).toBe("NOT_FOUND")
    }
  })
})

describe("photos", () => {
  it("show to anyone, the newest one first", async () => {
    const { app, as, url, addLocation, addPhoto } = await openStudio()
    const { roomIds } = await addLocation()
    await addPhoto(roomType, roomIds[0]!)
    const newest = await addPhoto(roomType, roomIds[0]!)
    const [annex] = (await app.api.locations.list(undefined, as("omar"))).locations
    const { photo } = annex!.rooms[0]!
    expect(photo!.id).toBe(newest)
    // Without the signature, so it's the booking page's visitors that this lets in.
    const response = await app.handler(new Request(new URL(new URL(photo!.url, url).pathname, url)))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
  })

  it("are pictures, from owners and admins", async () => {
    const { app, as, addLocation, addPhoto } = await openStudio()
    const { locationId } = await addLocation()
    expect(await refusalOf(addPhoto(locationType, locationId, "photo.png", "omar"))).toBe("FORBIDDEN")
    expect(await refusalOf(addPhoto(locationType, locationId, "photo.png", "alan"))).toBe("FORBIDDEN")
    const pdf = { name: "plan.pdf", contentType: "application/pdf", size: 10, subjectType: locationType } as const
    expect(await refusalOf(app.api.attachments.createUpload({ ...pdf, subjectId: locationId }, as("ada")))).toBe(
      "INVALID_INPUT"
    )
  })
})
