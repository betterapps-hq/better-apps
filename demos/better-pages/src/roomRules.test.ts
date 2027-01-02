import { describe, expect, it } from "vite-plus/test"
import { roomRules, pageActivity, spaceActivity } from "./roomRules"

const { page, space } = roomRules

describe("a page's room", () => {
  it("preserves Yjs relative positions as plain data across the wire", () => {
    class Item {
      client = 8
      clock = 15
    }
    const pos = { item: new Item(), assoc: 0 }
    const value = pageActivity.parse({
      writer: 8,
      said: 1,
      isPointing: false,
      caret: { anchor: pos, head: pos, at: 1, since: 0 }
    })
    expect(value.caret?.anchor.item).not.toBeInstanceOf(Item)
    expect(value.caret?.anchor.item).toEqual({ client: 8, clock: 15 })
    expect(page.presence).toEqual({ metadata: true, cursors: { maxConnections: 25 }, typing: { maxConnections: 50 } })
  })
  it("takes someone who only reads, who has no changes of their own", () => {
    const reader = { caret: null, isPointing: false, writer: null, said: 0 }
    expect(pageActivity.parse(reader)).toEqual(reader)
    expect(pageActivity.safeParse({ ...reader, writer: "me" }).success).toBe(false)
  })
})

describe("the space's room", () => {
  it("says who has which page open, without anyone's mouse", () => {
    const where = { pageId: null, caret: null, writer: null, revision: 3 }
    expect(spaceActivity.parse(where)).toEqual(where)
    expect(space.presence).toEqual({ metadata: true })
  })
})
