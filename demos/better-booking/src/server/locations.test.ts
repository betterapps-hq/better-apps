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
      locations.removeRoom({ roomId: roomIds[0]! }, omar),
      locations.listUses({ locationId }, omar)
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

describe("the rooms of an organization", () => {
  it("are up to a hundred, in all of its buildings together", async () => {
    const { app, as, addLocation } = await openStudio()
    const { locations } = app.api
    const rooms = Array.from({ length: 49 }, (_, index) => ({ name: `${index + 1}`, people: 2 }))
    const { locationId, roomIds } = await addLocation({ rooms })
    await addLocation({ name: "Hollis Street", rooms: [...rooms, { name: "50", people: 2 }] })
    const booth = { locationId, name: "Booth", people: 2 }
    await locations.addRoom(booth, as("ada"))

    const full = "You can have up to 100 rooms. Remove one that you don’t use first."
    await expect(locations.addRoom(booth, as("ada"))).rejects.toThrow(full)
    await expect(addLocation({ name: "The Yard", rooms: [{ name: "Barn", people: 9 }] })).rejects.toThrow(full)
    const { locations: all } = await locations.list(undefined, as("ada"))
    expect(all.map(({ rooms: { length } }) => length)).toEqual([50, 50])

    await locations.removeRoom({ roomId: roomIds[0]! }, as("ada"))
    await locations.addRoom(booth, as("ada"))
  })
})

describe("what’s in the way of removing a room", () => {
  const weekly = { recurrence: "FREQ=WEEKLY", maxOccurrences: 12 }

  /** A class in the Hall, and a drum lesson with someone coming to the Drum room for two weeks. */
  async function withUses() {
    const studio = await openStudio()
    const { locationId, roomIds } = await studio.addLocation()
    const [hall, drums] = roomIds as [string, string]
    const { seriesId, dates } = await studio.addClass({ ...guitar, resourceIds: [hall] })
    const { id: lessonId } = await studio.addLesson({ title: "Drum lesson", resourceIds: [drums], ...weekly }, "omar")
    const booked = await studio.bookLesson(lessonId, "Sam Okafor", "2027-01-11T10:00", { recurrenceCount: 2 })
    await studio.readEmails()
    const usesOf = async (roomId?: string) =>
      (await studio.app.api.locations.listUses({ locationId, roomId }, studio.as("grace"))).uses
    return { studio, locationId, hall, drums, seriesId, dates, lessonId, booking: booked.booking, usesOf }
  }

  it("is what people can book there, and what’s still to come", async () => {
    const { studio, hall, drums, seriesId, dates, lessonId, booking, usesOf } = await withUses()
    const guitarClass = {
      kind: "class",
      id: seriesId,
      title: "Beginner guitar",
      guest: null,
      dates: {
        count: 2,
        eventId: dates[0],
        first: at("2027-01-12T18:00"),
        last: at("2027-01-19T18:00"),
        timeZone,
        recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2"
      }
    }
    expect(await usesOf(hall)).toEqual([guitarClass])
    expect(await usesOf(drums)).toMatchObject([
      { kind: "eventType", id: lessonId, title: "Drum lesson", dates: null },
      { kind: "booking", id: booking.id, title: "Drum lesson", guest: "Sam Okafor", dates: { count: 2 } }
    ])
    expect((await usesOf()).map(({ kind }) => kind)).toEqual(["eventType", "class", "booking"])

    // With one of its dates there, the class doesn't go by that room.
    await studio.scheduling.updateEvent({ eventId: dates[1]!, resourceIds: [drums] }, studio.as("grace"))
    const [, moved] = await usesOf(drums)
    expect(moved).toMatchObject({ id: seriesId, dates: { count: 1, eventId: dates[1], recurrence: null } })
  })

  it("keeps the whole building as it was", async () => {
    const { studio, locationId, usesOf } = await withUses()
    const { locations } = studio.app.api
    await studio.goTo("2027-01-04T09:00")
    await locations.addRoom({ locationId, name: "Booth", people: 2 }, studio.as("ada"))
    await expect(locations.remove({ locationId }, studio.as("ada"))).rejects.toThrow(
      "The Annex is still in use. Give what’s in it another room first."
    )
    const [annex] = (await locations.list(undefined, studio.as("ada"))).locations
    expect(annex!.rooms.map(({ name }) => name)).toEqual(["Hall", "Drum room", "Booth"])
    expect(await usesOf(annex!.rooms[2]!.id)).toEqual([])
  })

  it("is only what’s in that building", async () => {
    const studio = await openStudio()
    const { locations } = studio.app.api
    const { locationId } = await studio.addLocation()
    const { roomIds } = await studio.addLocation({ name: "Hollis Street", rooms: [{ name: "Studio", people: 12 }] })
    await studio.addClass({ ...guitar, resourceIds: roomIds })
    expect(await locations.listUses({ locationId }, studio.as("ada"))).toEqual({ uses: [] })
    await locations.remove({ locationId }, studio.as("ada"))
    const left = (await locations.list(undefined, studio.as("ada"))).locations
    expect(left.map(({ name }) => name)).toEqual(["Hollis Street"])
  })

  it("isn’t something that only still names it", async () => {
    const { studio, locationId, hall, drums, dates, lessonId, booking, usesOf } = await withUses()
    const { app, as, scheduling } = studio
    await scheduling.updateEventType({ eventTypeId: lessonId, isArchived: true }, as("ada"))
    const { events } = await scheduling.getBooking({ bookingId: booking.id }, as("ada"))
    for (const { id } of events) {
      await scheduling.updateEvent({ eventId: id, resourceIds: [hall] }, as("ada"))
    }
    await studio.readEmails()
    expect(await usesOf(drums)).toEqual([])

    await app.api.locations.removeRoom({ roomId: drums }, as("ada"))
    const [annex] = (await app.api.locations.list(undefined, as("ada"))).locations
    expect(annex!.rooms.map(({ name }) => name)).toEqual(["Hall"])
    const { eventType } = await scheduling.getEventType({ eventTypeId: lessonId }, as("ada"))
    expect(eventType).toMatchObject({ isArchived: true, resourceIds: [] })
    // Everyone is where they were, so nobody hears about it.
    const { events: kept } = await scheduling.getBooking({ bookingId: booking.id }, as("ada"))
    expect(kept.map(({ resourceIds }) => resourceIds)).toEqual([[hall], [hall]])
    expect(await studio.readEmails()).toEqual([])

    // The class's last date is on January 19, and Sam's on the 18th.
    expect(dates).toHaveLength(2)
    await studio.goTo("2027-01-20T09:00")
    await app.api.locations.remove({ locationId }, as("ada"))
    expect(await app.api.locations.list(undefined, as("ada"))).toEqual({ locations: [] })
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
    expect(await refusalOf(addPhoto(locationType, locationId, {}, "omar"))).toBe("FORBIDDEN")
    expect(await refusalOf(addPhoto(locationType, locationId, {}, "alan"))).toBe("FORBIDDEN")
    const pdf = { name: "plan.pdf", contentType: "application/pdf", size: 10, subjectType: locationType } as const
    expect(await refusalOf(app.api.attachments.createUpload({ ...pdf, subjectId: locationId }, as("ada")))).toBe(
      "INVALID_INPUT"
    )
  })
})
