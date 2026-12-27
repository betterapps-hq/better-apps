import { describe, expect, it } from "vite-plus/test"
import { roomRules } from "./roomRules"

const { page, space } = roomRules

/** What a page's room passes on while this many tabs have it open. */
const sends = (connections: number) => page.sends({ connections } as Parameters<typeof page.sends>[0])

describe("a page's room", () => {
  it.each([
    [25, { cursors: true, typing: true }],
    [26, { cursors: false, typing: true }],
    [50, { cursors: false, typing: true }],
    [51, { cursors: false, typing: false }]
  ])("with %d tabs in it still sends carets, and less of what moves all the time", (connections, moving) => {
    expect(sends(connections)).toEqual({ metadata: true, userIds: true, ...moving })
  })

  it("takes someone who only reads, who has no changes of their own", () => {
    const reader = { caret: null, isPointing: false, writer: null, said: 0 }
    expect(page.metadata.parse(reader)).toEqual(reader)
    expect(page.metadata.safeParse({ ...reader, writer: "me" }).success).toBe(false)
  })
})

describe("the space's room", () => {
  it("says who has which page open, without anyone's mouse", () => {
    const where = { pageId: null, caret: null, writer: null, revision: 3 }
    expect(space.metadata.parse(where)).toEqual(where)
    expect(space.sends).toEqual({ metadata: true, userIds: true })
  })
})
