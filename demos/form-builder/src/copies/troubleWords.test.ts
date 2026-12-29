import { expect, it } from "vite-plus/test"
import type { CopyTrouble } from "../server/copies.server"
import { countMissing, describeTroubles, notArrived, troublesOf } from "./troubleWords"

const missing = (formId: string, amount: number) =>
  Array.from({ length: amount }, (_, at) => ({ formId, responseId: `answer-${at}` }))

const trouble = (changes: Partial<CopyTrouble>): CopyTrouble => ({
  id: "app",
  name: "Café job board",
  form: "repairs",
  isOff: false,
  missing: missing("repairs", 1),
  hasMore: false,
  ...changes
})

it("counts what’s missing", () => {
  expect(notArrived(countMissing([trouble({})]).words)).toBe("1 hasn’t arrived")
  expect(notArrived(countMissing([trouble({}), trouble({ missing: missing("repairs", 5) })]).words)).toBe(
    "6 haven’t arrived"
  )
  expect(notArrived(countMissing([trouble({ missing: missing("repairs", 100), hasMore: true })]).words)).toBe(
    "100+ haven’t arrived"
  )
})

it("says in one line what’s wrong with a form’s copies", () => {
  expect(describeTroubles([trouble({})])).toBe("1 copy hasn’t arrived")
  expect(describeTroubles([trouble({ missing: missing("repairs", 2) })])).toBe("2 copies haven’t arrived")
  expect(describeTroubles([trouble({}), trouble({ isOff: true, name: "Archive" })])).toBe(
    "Copies to Archive have stopped"
  )
})

it("keeps the troubles of each form apart", () => {
  const archive = trouble({
    id: "archive",
    form: "all",
    missing: [...missing("repairs", 1), ...missing("volunteers", 2)]
  })
  const all = [trouble({}), archive, trouble({ id: "off", form: "news", isOff: true, missing: [] })]
  expect(troublesOf(all, "repairs").map(({ id, missing: { length } }) => [id, length])).toEqual([
    ["app", 1],
    ["archive", 1]
  ])
  expect(troublesOf(all, "volunteers").map(({ id }) => id)).toEqual(["archive"])
  expect(troublesOf(all, "news").map(({ id }) => id)).toEqual(["off"])
  expect(troublesOf(all, "tools")).toEqual([])
})
