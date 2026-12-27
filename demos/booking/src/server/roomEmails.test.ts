import { describe, expect, it } from "vite-plus/test"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp } from "../../test/studio"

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
  const { seriesId, dates } = await studio.addClass({ resourceIds: [annex.roomIds[0]!], isLocationPublic: true })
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
    await studio.scheduling.updateSeries({ seriesId, resourceIds: [studioRoom] }, studio.as("grace"))
    expect((await studio.readEmails()).map(({ to, lines }) => [to, lines[0]]).toSorted()).toEqual([
      ["kofi@example.com", "From now on, Beginner guitar is in the Studio at Hollis Street. The times stay the same."],
      ["robin@example.com", "From now on, Beginner guitar is in the Studio at Hollis Street. The times stay the same."]
    ])
  })
})
