import { describe, expect, it } from "vite-plus/test"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio, signUp } from "../../test/studio"

stopTheClock()

/** A class in the Hall that Robin and Kofi go to, in a studio with two buildings. */
async function withClass() {
  const studio = await openStudio()
  const annex = await studio.addLocation({ directions: "Through the teal double doors" })
  const hollis = await studio.addLocation({
    name: "Hollis Street",
    address: "",
    directions: "",
    rooms: [{ name: "Studio", people: 12 }]
  })
  const { seriesId, dates } = await studio.addClass({ resourceIds: [annex.roomIds[0]!], capacity: 9 })
  await signUp(studio, dates[0]!, "Robin Vale", "Kofi Mensah")
  const emails = await studio.readEmails()
  return { studio, seriesId, dates, emails, hall: annex.roomIds[0]!, studioRoom: hollis.roomIds[0]! }
}

describe("emails about rooms", () => {
  it("say where to go once it’s booked", async () => {
    const { emails } = await withClass()
    expect(emails[0]).toEqual({
      to: "robin@example.com",
      subject: "You’re booked: Beginner guitar",
      lines: [
        "Tuesday, January 12, 6:00 to 7:30 PM (Europe/London)",
        "In the Hall at The Annex, 4 Mill Lane, London N1 6BD. Through the teal double doors."
      ]
    })
  })

  it("tell everyone coming that a date is in another room", async () => {
    const { studio, dates, studioRoom } = await withClass()
    await studio.scheduling.updateEvent({ eventId: dates[0]!, resourceIds: [studioRoom] }, studio.as("grace"))
    expect(await studio.readEmails()).toEqual(
      ["robin@example.com", "kofi@example.com"].map((to) => ({
        to,
        subject: "New room: Beginner guitar",
        lines: ["On Tuesday, January 12, Beginner guitar is in the Studio at Hollis Street. Same time, 6:00 PM."]
      }))
    )
  })

  it("tell them once when the whole class moves", async () => {
    const { studio, seriesId, studioRoom } = await withClass()
    await studio.scheduling.book({ seriesId, ...guestCalled("Lena Fischer") }, studio.as(null))
    await studio.readEmails()
    await studio.scheduling.updateSeries({ seriesId, resourceIds: [studioRoom] }, studio.as("grace"))
    // Lena is on every date, and the others on one.
    const one = "On Tuesday, January 12, Beginner guitar is in the Studio at Hollis Street. Same time, 6:00 PM."
    expect((await studio.readEmails()).map(({ to, lines }) => [to, ...lines]).toSorted()).toEqual([
      ["kofi@example.com", one],
      [
        "lena@example.com",
        "On Tue, Jan 12, Tue, Jan 19, Tue, Jan 26 and Tue, Feb 2, Beginner guitar is in the Studio at Hollis Street. The times stay the same."
      ],
      ["robin@example.com", one]
    ])
  })

  it("say where each date is when they’re in different rooms, in one email", async () => {
    const { studio, seriesId, hall, studioRoom } = await withClass()
    await studio.scheduling.book({ seriesId, ...guestCalled("Lena Fischer") }, studio.as(null))
    const { roomIds: barn } = await studio.addLocation({
      name: "The Yard",
      address: "",
      directions: "Past the gate",
      rooms: [{ name: "Barn", people: 9 }]
    })
    await studio.readEmails()
    await studio.scheduling.updateSeries(
      {
        seriesId,
        resourceIds: [studioRoom],
        resourcesByDate: [
          { date: "2027-01-19", resourceIds: barn },
          { date: "2027-02-02", resourceIds: [hall] }
        ]
      },
      studio.as("grace")
    )
    expect((await studio.readEmails()).filter(({ to }) => to === "lena@example.com")).toEqual([
      {
        to: "lena@example.com",
        subject: "New room: Beginner guitar",
        // February 2 stays in the Hall, so it isn't in here.
        lines: [
          "On Tue, Jan 12 and Tue, Jan 26, Beginner guitar is in the Studio at Hollis Street. The times stay the same.",
          "On Tuesday, January 19, Beginner guitar is in the Barn at The Yard. Same time, 6:00 PM.",
          "Past the gate"
        ]
      }
    ])
  })

  it("leave out a date that keeps its own room", async () => {
    const { studio, seriesId, dates, studioRoom } = await withClass()
    await studio.scheduling.book({ seriesId, ...guestCalled("Lena Fischer") }, studio.as(null))
    await signUp(studio, dates[1]!, "Amara Diallo")
    const { roomIds: barn } = await studio.addLocation({ name: "The Yard", rooms: [{ name: "Barn", people: 9 }] })
    await studio.scheduling.updateEvent({ eventId: dates[1]!, resourceIds: barn }, studio.as("grace"))
    await studio.readEmails()
    // The name changes on every date, and the room only where it was the Hall. So this has everyone in it.
    const settings = { title: "Guitar for beginners", resourceIds: [studioRoom] }
    await studio.scheduling.updateSeries({ seriesId, ...settings }, studio.as("grace"))
    const emails = await studio.readEmails()
    expect(emails.map(({ to }) => to).toSorted()).toEqual(["kofi@example.com", "lena@example.com", "robin@example.com"])
    expect(emails.find(({ to }) => to === "lena@example.com")?.lines).toEqual([
      "On Tue, Jan 12, Tue, Jan 26 and Tue, Feb 2, Guitar for beginners is in the Studio at Hollis Street. The times stay the same."
    ])
  })

  it("tell them where to go when it leaves the rooms", async () => {
    const { studio, seriesId, dates } = await withClass()
    const [address, link] = ["7 Wharf Road, London N1 7RW", "https://meet.example.com/guitar"]
    const move = { seriesId, resourceIds: [] }
    await studio.scheduling.updateSeries({ ...move, location: address }, studio.as("grace"))
    await studio.scheduling.updateEvent({ eventId: dates[0]!, location: link }, studio.as("grace"))
    const emails = (await studio.readEmails()).filter(({ to }) => to === "robin@example.com")
    const subject = "New place: Beginner guitar"
    expect(emails.map((email) => [email.subject, ...email.lines])).toEqual([
      [subject, "On Tuesday, January 12, Beginner guitar is somewhere new. Same time, 6:00 PM.", address],
      [subject, "On Tuesday, January 12, Beginner guitar is somewhere new. Same time, 6:00 PM.", link]
    ])
  })

  it("say so when nobody knows yet where it will be, and tell them once it’s clear", async () => {
    const { studio, seriesId } = await withClass()
    await studio.scheduling.updateSeries({ seriesId, resourceIds: [] }, studio.as("grace"))
    await studio.scheduling.updateSeries({ seriesId, location: "7 Wharf Road" }, studio.as("grace"))
    const emails = (await studio.readEmails()).filter(({ to }) => to === "robin@example.com")
    expect(emails.map(({ lines }) => lines[1])).toEqual(["We’ll tell you where soon.", "7 Wharf Road"])
  })

  it("aren’t sent for changes that leave it where it was", async () => {
    const { studio, seriesId, dates } = await withClass()
    await studio.scheduling.updateSeries({ seriesId, title: "Guitar for beginners" }, studio.as("grace"))
    await studio.scheduling.updateEvent({ eventId: dates[0]!, capacity: 9 }, studio.as("grace"))
    expect(await studio.readEmails()).toEqual([])
  })
})
