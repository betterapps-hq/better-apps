import { describe, expect, it } from "vite-plus/test"
import { createValues } from "./values.js"

/** Values the room took once, with `field` and `rows` in them. */
function taken() {
  const values = createValues()
  values.change({ field: null, rows: [] })
  values.accept(values.send().seq)
  return values
}

describe("own values", () => {
  it("sends every value under a new number, and keeps the same object until one changes", () => {
    const values = taken()
    const before = values.current()
    values.change({ field: null })
    expect(values.current()).toBe(before)
    values.change({ field: "due" })
    expect(values.hasUnsent(["rows"])).toBe(false)
    expect(values.hasUnsent(["field"])).toBe(true)
    expect(values.send()).toEqual({ seq: 2, value: { field: "due", rows: [] } })
    expect(values.hasUnsent(null)).toBe(false)
  })

  it("drops only the refused change, and sends again what went with it since", () => {
    const values = taken()
    values.change({ field: 7 })
    const refused = values.send().seq
    values.change({ rows: ["row-1"] })
    const repeated = values.send().seq
    expect(values.reject(refused)).toBe(false)
    expect(values.current()).toEqual({ field: null, rows: ["row-1"] })
    // The room refuses this one too, for the value it repeated, which isn't the new change's fault.
    expect(values.reject(repeated)).toBe(true)
    expect(values.hasUnsent(null)).toBe(true)
    const again = values.send()
    expect(again.value).toEqual({ field: null, rows: ["row-1"] })
    // Refused on its own, it's dropped as well.
    expect(values.reject(again.seq)).toBe(false)
    expect(values.current()).toEqual({ field: null, rows: [] })
  })

  it("forgets a change that waits to go again once the room takes a later value of it", () => {
    const values = taken()
    values.change({ field: 7 })
    const refused = values.send().seq
    values.change({ rows: ["row-1"] })
    const repeated = values.send().seq
    values.change({ field: "due", rows: ["row-2"] })
    const { seq } = values.send()
    values.reject(refused)
    expect(values.reject(repeated)).toBe(true)
    values.change({ field: "note" })
    values.accept(seq)
    expect(values.current()).toEqual({ field: "note", rows: ["row-2"] })
    expect(values.send().value).toEqual({ field: "note", rows: ["row-2"] })
    values.accept(seq + 1)
    expect(values.hasUnsent(null)).toBe(false)
  })

  it("keeps changes that wait to be sent as one, however many there are", () => {
    const values = taken()
    let reads = 0
    values.change({
      get field() {
        reads += 1
        return "due"
      }
    })
    for (let row = 0; row < 1000; row += 1) {
      values.change({ rows: [String(row)] })
    }
    expect(values.current()).toEqual({ field: "due", rows: ["999"] })
    expect(reads).toBeLessThan(5)
  })

  it("ignores answers to messages it no longer waits for", () => {
    const values = taken()
    values.change({ field: "due" })
    const { seq } = values.send()
    values.resend()
    expect(values.reject(seq)).toBe(false)
    values.accept(seq)
    expect(values.current()).toEqual({ field: "due", rows: [] })
    expect(values.hasUnsent(["rows"])).toBe(true)
  })
})
