// A page's room: who gets in with what, and what it keeps. The tabs are real ones, on WebSockets in memory.
import { waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { clientOf } from "../../test/client"
import { minute, pass, second } from "../../test/clock"
import { openElsewhere, type OtherTab } from "../../test/elsewhere"
import { addPage } from "../../test/openDay"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { deletePage } from "../pages/pages.functions"
import { setRole } from "../spaces/spaces.functions"

const day = setUpOpenDay()

const pageId = "open-day-order"

beforeEach(async () => {
  await addPage({ id: pageId, title: "Running order" })
})

const isSaved = async (...tabs: OtherTab[]) =>
  waitFor(() => expect(tabs.map((tab) => tab.status())).toEqual(tabs.map(() => "saved")))

/** The page's room, as the app's server reaches it. */
const room = () =>
  day.site.pageRooms.getByName(pageId) as unknown as {
    admit(pass: { canWrite: boolean }): Promise<string>
    outline(): Promise<{ title: string; words: string }>
    recheck(): Promise<void>
    fetch(request: Request): Promise<Response>
  }

async function openSocket() {
  const opened = await clientOf(day.grace).texts.open({ pageId })
  if (!("ticket" in opened)) {
    throw new Error("Expected a WebSocket ticket.")
  }
  return opened
}

/** Knocks at the room with a ticket, or without one. */
const knock = async (ticket?: string) =>
  room().fetch(
    new Request(`https://pages.localhost/api/apps/texts/rooms/${pageId}${ticket ? `?ticket=${ticket}` : ""}`, {
      headers: { upgrade: "websocket" }
    })
  )

describe("a ticket", () => {
  it("lets one tab in, once", async () => {
    const { ticket, canWrite } = await openSocket()
    expect(canWrite).toBe(true)

    expect((await knock(ticket)).status).toBe(101)
    expect((await knock(ticket)).status).toBe(403)
  })

  it("works for a minute", async () => {
    const { ticket } = await openSocket()

    vi.setSystemTime(Date.now() + minute)

    expect((await knock(ticket)).status).toBe(403)
  })

  it("is needed, whatever the tab says about itself", async () => {
    expect((await knock()).status).toBe(403)
    const claim = new Request(`https://pages.localhost/${pageId}`, {
      headers: { upgrade: "websocket", "x-page-pass": JSON.stringify({ canWrite: true }) }
    })
    expect((await room().fetch(claim)).status).toBe(403)
  })

  it("isn't given to someone outside the space, or for a page that doesn't exist", async () => {
    const refusal = { code: "NOT_FOUND", message: "That page doesn’t exist, or you can’t open it." }

    await expect(clientOf(day.noor).texts.open({ pageId })).rejects.toMatchObject(refusal)
    await expect(clientOf(day.grace).texts.open({ pageId: "another" })).rejects.toMatchObject(refusal)
  })

  it("only lets a WebSocket through to the room", async () => {
    const { address, ticket } = await openSocket()

    expect((await day.grace.fetch(`${address}?ticket=${ticket}`)).status).toBe(426)
  })
})

describe("what's written", () => {
  it("reaches everyone who has the page open, and comes together when two write at once", async () => {
    const grace = openElsewhere(day.grace, pageId)
    const dorothy = openElsewhere(day.dorothy, pageId)
    const katherine = openElsewhere(day.katherine, pageId)
    await isSaved(grace, dorothy, katherine)

    grace.goAfter("sandwiches")
    dorothy.goAfter("last visitors in")
    grace.write(" and soup")
    dorothy.write(", coats on")

    for (const tab of [grace, dorothy, katherine]) {
      await waitFor(() => {
        expect(tab.sees().words).toContain("Noon: sandwiches and soup, if Ada remembers.")
        expect(tab.sees().words).toContain("Four: last visitors in, coats on.")
      })
    }
  })

  it("is refused from a tab that may only read, and stays there", async () => {
    const katherine = openElsewhere(day.katherine, pageId)
    const grace = openElsewhere(day.grace, pageId)
    await isSaved(katherine, grace)

    // Their own app doesn't let them, so this is what a changed one would do.
    katherine.goAfter("sandwiches")
    katherine.write(" for me")
    await pass(second)
    grace.goAfter("sandwiches")
    grace.write(" and soup")

    await waitFor(async () => expect((await room().outline()).words).toContain("sandwiches and soup"))
    expect((await room().outline()).words).not.toContain("for me")
    expect(grace.sees().words).not.toContain("for me")
  })

  it("is still there after the room slept, with the tabs still connected", async () => {
    const grace = openElsewhere(day.grace, pageId)
    const dorothy = openElsewhere(day.dorothy, pageId)
    await isSaved(grace, dorothy)
    grace.goAfter("sandwiches")
    grace.write(" and soup")
    await waitFor(() => expect(dorothy.sees().words).toContain("sandwiches and soup"))

    day.site.pageRooms.sleep()
    dorothy.goAfter("and soup")
    dorothy.write(" and tea")

    await waitFor(() => expect(grace.sees().words).toContain("sandwiches and soup and tea"))
    day.site.pageRooms.sleep()
    expect((await room().outline()).words).toContain("sandwiches and soup and tea")
  })

  it("is kept through many changes, whose pieces are put together", async () => {
    const grace = openElsewhere(day.grace, pageId)
    await isSaved(grace)
    grace.goAfter("sandwiches")
    for (let count = 0; count < 520; count += 1) {
      grace.write(count % 100 === 0 ? "!" : ".")
    }
    const written = grace.sees().words
    await waitFor(async () => expect((await room().outline()).words).toBe(written), { timeout: 10_000 })

    day.site.pageRooms.sleep()

    expect((await room().outline()).words).toBe(written)
  })
})

describe("someone in the page", () => {
  it("is checked again every fifteen minutes, without noticing", async () => {
    const asked = vi.spyOn(day.grace, "fetch")
    const timesAsked = () => asked.mock.calls.filter(([address]) => String(address).includes("/texts/")).length
    const grace = openElsewhere(day.grace, pageId)
    await isSaved(grace)
    expect(timesAsked()).toBe(1)

    await pass(14 * minute)
    expect(timesAsked()).toBe(1)
    await pass(minute + 5 * second)

    await waitFor(() => expect(timesAsked()).toBe(2))
    await isSaved(grace)
    grace.goAfter("sandwiches")
    grace.write(" and soup")
    await waitFor(async () => expect((await room().outline()).words).toContain("sandwiches and soup"))
  })

  it("is checked on their own time, however late someone else came", async () => {
    const timesAsked = (who: typeof day.grace) => {
      const asked = vi.spyOn(who, "fetch")
      return () => asked.mock.calls.filter(([address]) => String(address).includes("/texts/")).length
    }
    const [graceAsked, dorothyAsked] = [timesAsked(day.grace), timesAsked(day.dorothy)]
    const grace = openElsewhere(day.grace, pageId)
    await isSaved(grace)
    await pass(5 * minute)
    const dorothy = openElsewhere(day.dorothy, pageId)
    await isSaved(grace, dorothy)

    await pass(10 * minute + 5 * second)
    await waitFor(() => expect(graceAsked()).toBe(2))
    expect(dorothyAsked()).toBe(1)

    await pass(5 * minute)
    await waitFor(() => expect(dorothyAsked()).toBe(2))
    expect(graceAsked()).toBe(2)
    await isSaved(grace, dorothy)
  })

  it("can write as soon as they're allowed to, and no longer than that", async () => {
    const alan = openElsewhere(day.alan, pageId)
    await isSaved(alan)
    const write = async (words: string) => {
      alan.goAfter("sandwiches")
      alan.write(words)
      await pass(5 * second)
      return (await room().outline()).words.includes(words)
    }

    await day.ada.ask(() => setRole({ data: { userId: day.alan.id, role: "writer" } }))
    await pass(5 * second)
    expect(await write(" with ham")).toBe(true)
    await day.ada.ask(() => setRole({ data: { userId: day.alan.id, role: "commenter" } }))
    await pass(5 * second)
    expect(await write(" with cheese")).toBe(false)
  })

  it("is out once the page is deleted, and its text is gone", async () => {
    const grace = openElsewhere(day.grace, pageId)
    await isSaved(grace)
    grace.goAfter("sandwiches")
    grace.write(" and soup")
    await waitFor(async () => expect((await room().outline()).words).toContain("and soup"))

    await day.ada.ask(() => deletePage({ data: { pageId } }))
    await pass(20 * second)

    expect(grace.status()).toBe("refused")
    day.site.pageRooms.sleep()
    expect((await room().outline()).words).not.toContain("and soup")
  })
})
