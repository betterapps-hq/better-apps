import { describe, expect, it } from "vite-plus/test"
import { withOpened } from "./withOpened"

const thread = (id: string, day: number, status = "open") => ({ id, status, createdAt: new Date(2026, 0, day) })
const idsIn = (threads: { id: string }[]) => threads.map(({ id }) => id).join()

const listed = [thread("c", 6), thread("b", 4)]

describe("withOpened", () => {
  it("adds a thread the list hasn't loaded, where its date puts it", () => {
    expect(idsIn(withOpened(listed, "open", thread("a", 1)))).toBe("c,b,a")
    expect(idsIn(withOpened(listed, "open", thread("d", 8)))).toBe("d,c,b")
  })

  it("keeps the list as it is when the thread is in it, or none is open", () => {
    expect(idsIn(withOpened(listed, "open", thread("b", 4)))).toBe("c,b")
    expect(idsIn(withOpened(listed, "open", null))).toBe("c,b")
  })

  it("leaves a resolved thread out of the open ones", () => {
    expect(idsIn(withOpened(listed, "open", thread("a", 1, "resolved")))).toBe("c,b")
    expect(idsIn(withOpened([], "resolved", thread("a", 1, "resolved")))).toBe("a")
  })
})
