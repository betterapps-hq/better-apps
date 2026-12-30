import type { DatabaseAdapter } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import type { Engine } from "./loadRun.js"
import { shareOf } from "./queries.js"

function share() {
  const db = { findMany: async () => [], batch: vi.fn<DatabaseAdapter["batch"]>(async () => []) }
  const emit = vi.fn<Engine["emit"]>()
  // Only what counts queries is used here.
  const { engine, hasRoomFor } = shareOf({ db, emit, identity: {}, subjects: {} } as unknown as Engine)
  /** How many more queries fit. */
  const left = () => Array.from({ length: 50 }, (_, index) => index + 1).filter(hasRoomFor).length
  return { engine, left, db, emit }
}

const row = { id: "1", a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9 }

describe("shareOf", () => {
  it("counts each read, and every statement of a batch", async () => {
    const { engine, left, db } = share()
    expect(left()).toBe(46)
    await engine.db.findMany({ model: "workflows.run" })
    expect(left()).toBe(45)
    await engine.db.batch([
      { type: "updateMany", model: "workflows.run", where: [], update: {} },
      // Ten columns, so ten rows to an insert.
      { type: "createMany", model: "workflows.run", data: Array.from({ length: 21 }, () => row) }
    ])
    expect(left()).toBe(41)
    expect(db.batch).toHaveBeenCalledOnce()
  })

  it("counts the inserts that events take, once they're written with a batch or before", async () => {
    const { engine, left, emit } = share()
    for (let count = 0; count < 10; count += 1) {
      engine.emit("user.removed", { userId: "lea" }, { author: null })
    }
    expect(emit).toHaveBeenLastCalledWith("user.removed", { userId: "lea" }, { author: null })
    expect(left()).toBe(44)
    await engine.db.batch([{ type: "deleteMany", model: "workflows.run", where: [] }])
    expect(left()).toBe(43)
  })
})
