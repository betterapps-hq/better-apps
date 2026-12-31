import { describe, expect, it } from "vite-plus/test"
import { nextDates } from "./nextDates"

/** Classes with a date on each of some days, in pages of three. */
function calendar(days: Record<string, number[]>) {
  const asked: string[][] = []
  const all = Object.entries(days)
    .flatMap(([seriesId, own]) => own.map((day) => ({ seriesId, day })))
    .toSorted((a, b) => a.day - b.day)
  return {
    asked,
    read: async (classIds: string[]) => {
      asked.push(classIds)
      const found = all.filter(({ seriesId }) => classIds.includes(seriesId))
      return { events: found.slice(0, 3), cursor: found.length > 3 ? "more" : null }
    }
  }
}

describe("nextDates", () => {
  it("takes one call when every class is on its first page", async () => {
    const { asked, read } = calendar({ choir: [2, 9], drums: [1, 8] })
    expect(await nextDates(["choir", "drums"], read)).toEqual([
      { seriesId: "drums", day: 1 },
      { seriesId: "choir", day: 2 }
    ])
    expect(asked).toHaveLength(1)
  })

  it("finds a class that starts after a full page of others", async () => {
    const { asked, read } = calendar({ daily: [1, 2, 3, 4, 5, 6, 7, 8], choir: [20, 27], drums: [30], over: [] })
    expect(await nextDates(["daily", "choir", "drums", "over"], read)).toEqual([
      { seriesId: "daily", day: 1 },
      { seriesId: "choir", day: 20 },
      { seriesId: "drums", day: 30 }
    ])
    expect(asked).toEqual([
      ["daily", "choir", "drums", "over"],
      ["choir", "drums", "over"]
    ])
  })

  it("asks about at most a hundred at once, and about none when there are none", async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `class-${index}`)
    const many = calendar(Object.fromEntries(ids.map((id, index) => [id, [index]])))
    expect(await nextDates(ids, many.read)).toHaveLength(101)
    expect(Math.max(...many.asked.map((each) => each.length))).toBe(100)

    const none = calendar({})
    expect(await nextDates([], none.read)).toEqual([])
    expect(none.asked).toEqual([])
  })
})
