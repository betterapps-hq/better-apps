import { tz } from "@date-fns/tz"
import { isSameWeek } from "date-fns"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { openEmptyStudio } from "../../test/studio"
import { addSampleSchedule } from "./sampleSchedule.server"
import * as sample from "./sampleStudio"

afterEach(() => void vi.useRealTimers())

/** Fills the studio the way its first start does, at a moment in London. */
async function fill(now: string) {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] })
  const studio = openEmptyStudio()
  const { app, orgId } = studio
  const ids = await addSampleSchedule(app, orgId, (id) => ({
    userId: id,
    orgId,
    roles: [sample.hosts.find((host) => host.id === id)!.role]
  }))
  return { ...studio, ids }
}

describe("the sample studio", () => {
  // The first start can be at any time, and what's over then is marked as such.
  it.each([
    ["a Monday before it opens", "2027-01-11T06:00:00Z"],
    ["a Wednesday at noon", "2026-08-12T11:00:00Z"],
    ["a Saturday night", "2026-12-26T23:30:00Z"],
    ["the Sunday the clocks go forward", "2027-03-28T00:59:00Z"],
    ["the week they go back", "2026-10-22T12:00:00Z"],
    ["a leap day", "2028-02-29T10:00:00Z"]
  ])("fills up on %s", async (_name, now) => {
    const { scheduling, orgId, as, ids, readEmails } = await fill(now)
    const { bookings } = await scheduling.listBookings({ hasEventType: true, from: new Date(0), limit: 100 }, as("ada"))
    expect(bookings).toHaveLength(sample.bookings.length + 1)
    const { series } = await scheduling.listSeries({ orgId, hasEventType: false })
    expect(series.map(({ title }) => title).toSorted()).toEqual(["Beginner guitar", "Drum circle", "Music theory"])

    const { waiting } = sample.classes[0]!
    const { events } = await scheduling.listEvents({
      orgId,
      seriesId: ids.get("beginner-guitar")!,
      from: new Date(0),
      limit: 100
    })
    expect(isSameWeek(events[0]!.startTime, now, { weekStartsOn: 1, in: tz(sample.timeZone) })).toBe(true)
    expect(events.filter(({ waitlisted }) => waitlisted).map(({ waitlisted }) => waitlisted)).toEqual([
      waiting!.names.length
    ])
    // Nobody in the samples gets an email.
    expect(await readEmails()).toEqual([])
  })
})
