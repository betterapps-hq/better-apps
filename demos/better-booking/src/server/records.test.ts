import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { describe, expect, it } from "vite-plus/test"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio } from "../../test/studio"

stopTheClock()

describe("the address of a booking page", () => {
  it("comes from its title, with a number when the studio has that one", async () => {
    const studio = await openStudio()
    const lesson = await studio.addLesson({ title: "Pièce de piano" })
    const same = await studio.addLesson({ title: "Pièce de piano" })
    const { seriesId } = await studio.addClass({ title: "Pièce de piano" })
    const { series } = await studio.scheduling.getSeries({ seriesId })
    expect([lesson, same, series].map(({ metadata }) => metadata?.slug)).toEqual([
      "piece-de-piano",
      "piece-de-piano-2",
      "piece-de-piano-3"
    ])
  })

  it("is never where guests find their own bookings", async () => {
    const studio = await openStudio()
    expect((await studio.addLesson({ title: "Bookings" })).metadata.slug).toBe("bookings-2")
  })

  it("stays when the name changes, so links to it keep working", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { eventType } = await studio.scheduling.updateEventType(
      { eventTypeId, title: "Organ lesson", metadata: { slug: "mine", canAddFiles: true } },
      studio.as("ada")
    )
    expect(eventType).toMatchObject({ title: "Organ lesson", metadata: { slug: "piano-lesson", canAddFiles: true } })
    expect(await studio.records.urlOf({ subjectType: schedulingSubjectTypes.eventType, subjectId: eventTypeId })).toBe(
      "http://booking.localhost/book/hollis-street/piano-lesson"
    )
  })

  it("has the booking’s key for a guest, and leads home for what’s gone", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:00"), ...guestCalled("Robin Vale") },
      studio.as(null)
    )
    const url = await studio.records.urlOf({ subjectType: schedulingSubjectTypes.booking, subjectId: booking.id })
    expect(url).toMatch(new RegExp(`^http://booking\\.localhost/book/hollis-street/bookings/${booking.id}#key=.{20,}$`))
    expect(await studio.records.urlOf({ subjectType: schedulingSubjectTypes.booking, subjectId: "gone" })).toBe("/")
  })
})
