import { describe, expect, it } from "vite-plus/test"
import type { Member } from "../spaces/members.server"
import { placeIn } from "./placeIn"

const grace: Member = {
  id: "grace",
  name: "Grace Hopper",
  isGuest: false,
  email: "grace@example.com",
  role: "writer"
}
const guest: Member = { ...grace, isGuest: true, email: null }
const caret = { anchor: {}, head: {}, at: 0, since: 0 }
const titleOf = () => "Running order"

const here = (pageId: string | null, isWriting = false) => ({
  status: "present" as const,
  metadata: { pageId, caret: isWriting ? caret : null, writer: 1 }
})

describe("placeIn", () => {
  it("says which page someone is in, and whether they're writing", () => {
    expect(placeIn(grace, here("order"), titleOf)).toBe("In Running order")
    expect(placeIn(grace, here("order", true), titleOf)).toBe("Writing in Running order")
    expect(placeIn(grace, here(null), titleOf)).toBe("Here now")
  })

  it("says who's a guest", () => {
    expect(placeIn(guest, here("order"), titleOf)).toBe("Guest, in Running order")
    expect(placeIn(guest, undefined, titleOf)).toBe("Guest")
  })

  it("gives the address of whoever isn't here", () => {
    expect(placeIn(grace, undefined, titleOf)).toBe("grace@example.com")
  })

  it("only says that someone isn't here to those who can't see the address", () => {
    expect(placeIn({ ...grace, email: null }, undefined, titleOf)).toBe("Not here now")
  })
})
