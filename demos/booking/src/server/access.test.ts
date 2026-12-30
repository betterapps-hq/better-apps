import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { describe, expect, it } from "vite-plus/test"
import { refusalOf } from "../../test/refusals"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio, signUp, type UserId } from "../../test/studio"
import { handoutsType } from "../files/handoutsType"

stopTheClock()

const monday = at("2027-01-11T09:00")

describe("who changes what in a studio", () => {
  it("lets a teacher run their own class, and its owner and admins run all of them", async () => {
    const studio = await openStudio()
    const omars = await studio.addClass({ title: "Drum circle" }, "omar")
    const graces = await studio.addClass({}, "grace")
    const rename = (seriesId: string, who: UserId) =>
      refusalOf(studio.scheduling.updateSeries({ seriesId, description: `By ${who}` }, studio.as(who)))

    expect(await rename(omars.seriesId, "omar")).toBeNull()
    expect(await rename(omars.seriesId, "grace")).toBeNull()
    expect(await rename(graces.seriesId, "ada")).toBeNull()
    expect(await rename(graces.seriesId, "omar")).toBe("FORBIDDEN")
    expect(await rename(graces.seriesId, "alan")).toBe("FORBIDDEN")
  })

  it("shows who’s coming to a class’s own host, and to nobody else’s", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass({}, "grace")
    const list = (who: UserId | null) =>
      refusalOf(studio.scheduling.listAttendees({ eventId: dates[0]! }, studio.as(who)))
    expect(await list("grace")).toBeNull()
    expect(await list("ada")).toBeNull()
    expect(await list("omar")).toBe("FORBIDDEN")
    expect(await list("alan")).toBe("FORBIDDEN")
    expect(await list("robin")).toBe("FORBIDDEN")
    expect(await list(null)).toBe("UNAUTHENTICATED")
  })

  it("keeps a class’s bookings from everyone else who works there, and shows them a lesson’s", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({}, "grace")
    const [seat] = await signUp(studio, dates[0]!, "Robin Vale")
    const { id: eventTypeId } = await studio.addLesson({}, "ada")
    const { booking: lesson } = await studio.bookLesson(eventTypeId, "Kofi Mensah", "2027-01-11T09:00")
    /** Which of the two bookings someone gets, in each way there is to ask. */
    const seenBy = async (who: UserId) => {
      const idsIn = async (input: { seriesId?: string }) => {
        const { bookings } = await studio.scheduling.listBookings(input, studio.as(who))
        return bookings.map(({ booking: { id } }) => (id === lesson.id ? "lesson" : "seat")).toSorted()
      }
      return {
        listed: await idsIn({}),
        ofClass: await idsIn({ seriesId }),
        seat: await refusalOf(studio.scheduling.getBooking({ bookingId: seat!.bookingId }, studio.as(who)))
      }
    }

    const everything = { listed: ["lesson", "seat"], ofClass: ["seat"], seat: null }
    expect(await seenBy("grace")).toEqual(everything)
    expect(await seenBy("ada")).toEqual(everything)
    expect(await seenBy("omar")).toEqual({ listed: ["lesson"], ofClass: [], seat: "NOT_FOUND" })
    expect(await seenBy("alan")).toEqual({ listed: [], ofClass: [], seat: "NOT_FOUND" })
  })

  it("lets people change their own hours, and its owner everyone’s", async () => {
    const studio = await openStudio()
    const hoursOf = async (who: UserId) =>
      (await studio.scheduling.listSchedules({ userId: who }, studio.as("ada"))).schedules[0]!.id
    const change = async (whose: UserId, who: UserId) =>
      refusalOf(studio.scheduling.updateSchedule({ scheduleId: await hoursOf(whose), name: "Hours" }, studio.as(who)))
    expect(await change("omar", "omar")).toBeNull()
    expect(await change("omar", "ada")).toBeNull()
    expect(await change("ada", "omar")).toBe("FORBIDDEN")
    expect(await change("ada", "alan")).toBe("NOT_FOUND")
  })
})

describe("a private page", () => {
  it("opens for its studio, and for a guest with a link that lets them book", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ title: "Parent meeting", isPublic: false })
    const open = (who: UserId | null) => refusalOf(studio.scheduling.getEventType({ eventTypeId }, studio.as(who)))
    expect(await open("omar")).toBeNull()
    expect(await open("alan")).toBe("NOT_FOUND")
    expect(await open(null)).toBe("UNAUTHENTICATED")

    const { link } = await studio.app.api.shortLinks.create(
      {
        target: { subjectType: schedulingSubjectTypes.eventType, subjectId: eventTypeId },
        grantsView: true,
        metadata: { sharedOn: "Email" }
      },
      studio.as("ada")
    )
    const opened = await studio.app.handler(new Request(link.shortUrl!))
    const cookie = opened?.headers.getSetCookie()[0]?.split(";")[0] ?? ""
    const withLink = { request: new Request(studio.url, { headers: { cookie } }) }
    expect(await refusalOf(studio.scheduling.getEventType({ eventTypeId }, withLink))).toBeNull()
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: monday, ...guestCalled("Robin Vale") },
      withLink
    )
    expect(booking.status).toBe("confirmed")
  })

  it("is only shared by someone who runs it", async () => {
    const studio = await openStudio()
    const { id: subjectId } = await studio.addLesson({ title: "Parent meeting", isPublic: false })
    const share = (who: UserId) =>
      refusalOf(
        studio.app.api.shortLinks.create(
          {
            target: { subjectType: schedulingSubjectTypes.eventType, subjectId },
            grantsView: true,
            metadata: { sharedOn: "" }
          },
          studio.as(who)
        )
      )
    expect(await share("ada")).toBeNull()
    expect(await share("omar")).toBe("FORBIDDEN")
    expect(await share("alan")).toBe("NOT_FOUND")
  })
})

describe("files", () => {
  const upload = async (
    { app, as }: Awaited<ReturnType<typeof openStudio>>,
    subjectType: typeof handoutsType | typeof schedulingSubjectTypes.booking,
    subjectId: string,
    who: UserId
  ) =>
    refusalOf(
      app.api.attachments.createUpload(
        { name: "Scales.pdf", contentType: "application/pdf", size: 100, subjectType, subjectId },
        as(who)
      )
    )

  it("go on a class only from whoever runs it", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass({}, "grace")
    expect(await upload(studio, handoutsType, seriesId, "grace")).toBeNull()
    expect(await upload(studio, handoutsType, seriesId, "omar")).toBe("FORBIDDEN")
    expect(await upload(studio, handoutsType, seriesId, "alan")).toBe("NOT_FOUND")
  })

  it("go on a booking from its guest and its host", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({}, "omar")
    // Robin has no account. The browser they booked in is what knows them.
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: monday, ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    expect(await upload(studio, schedulingSubjectTypes.booking, booking.id, "robin")).toBeNull()
    expect(await upload(studio, schedulingSubjectTypes.booking, booking.id, "omar")).toBeNull()
    expect(await upload(studio, schedulingSubjectTypes.booking, booking.id, "alan")).toBe("NOT_FOUND")
  })
})
