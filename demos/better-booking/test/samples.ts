// What stories show in the studio: enough of everything to look like one that's open.
import { samplePhoto } from "../src/demo/samplePhotos"
import { addSampleSchedule } from "../src/demo/sampleSchedule.server"
import { locations } from "../src/demo/sampleStudio"
import { locationType, roomType } from "../src/locations/photoTypes"
import { setClock } from "./clock"
import { at, signUp, type openStudio } from "./studio"

type Studio = Awaited<ReturnType<typeof openStudio>>

/** A week of lessons with Ada and Omar, one of them still to confirm, and a class of Grace's that's full on Tuesday. */
export async function fillWeek(studio: Studio) {
  const { id: piano } = await studio.addLesson({
    description: "Scales, and a piece you like. For any age.",
    location: "Studio 2",
    isLocationPublic: true,
    recurrence: "FREQ=WEEKLY",
    maxOccurrences: 6
  })
  const { id: audition } = await studio.addLesson({
    title: "Audition",
    durationMinutes: 60,
    requiresConfirmation: true
  })
  const { id: drums } = await studio.addLesson({ title: "Drum lesson", location: "Studio 1" }, "omar")
  const { seriesId, dates } = await studio.addClass({
    description: "First chords, strumming and a song by the end of the month.",
    location: "Studio 1",
    isLocationPublic: true,
    startTime: "2027-01-05T18:00"
  })
  const { booking } = await studio.bookLesson(piano, "Julia Robinson", "2027-01-05T09:45", { recurrenceCount: 3 })
  await studio.bookLesson(piano, "Kofi Mensah", "2027-01-04T11:15", { recurrenceCount: 1 })
  await studio.bookLesson(piano, "Robin Vale", "2027-01-07T14:15", { recurrenceCount: 1 }, "robin")
  await studio.bookLesson(audition, "Ines Duarte", "2027-01-06T14:30")
  await studio.bookLesson(drums, "Sam Okafor", "2027-01-05T10:30")
  await studio.bookLesson(drums, "Priya Raman", "2027-01-08T09:00")
  await signUp(studio, dates[0]!, "Kofi Mensah", "Julia Robinson", "Sam Okafor")
  return { piano, audition, drums, seriesId, dates, bookingId: booking.id }
}

/** A lesson that Robin has with Ada on January 11, on the studio's site. */
export async function bookPiano(studio: Studio, settings: Parameters<Studio["addLesson"]>[0] = {}) {
  const { id } = await studio.addLesson({ location: "Studio 2", ...settings })
  const { booking, events } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", {}, "robin")
  return { bookingId: booking.id, eventId: events[0]!.id, address: `/book/${studio.orgId}/bookings/${booking.id}` }
}

/** A day that Ada is away, and one on which she starts late. */
export async function takeTimeOff({ scheduling, as }: Studio) {
  const { schedules } = await scheduling.listSchedules({ userId: "ada" }, as("ada"))
  await scheduling.updateSchedule(
    {
      scheduleId: schedules[0]!.id,
      overrides: [
        { from: "2027-01-14", to: "2027-01-15", hours: [], note: "Half-term" },
        { from: "2027-01-20", to: "2027-01-20", hours: [["12:00", "17:00"]] }
      ]
    },
    as("ada")
  )
}

/**
 * The studio that the demo starts with, on a Tuesday afternoon: two buildings with photos, and lessons and classes in
 * their rooms. Gives back everything's id, by its name in the samples.
 */
export async function fillStudio({ app, orgId, identity, addPhoto }: Studio, now = "2027-01-12T14:50") {
  setClock(at(now))
  const ids = await addSampleSchedule(app, orgId, (host) => identity.actor(host))
  await Promise.all(
    locations.flatMap(({ id, rooms }) => [
      samplePhoto(id).then(async (photo) => addPhoto(locationType, ids.get(id)!, photo)),
      ...rooms.map(async (room) => addPhoto(roomType, ids.get(room.id)!, await samplePhoto(room.id)))
    ])
  )
  return (name: string) => ids.get(name)!
}
