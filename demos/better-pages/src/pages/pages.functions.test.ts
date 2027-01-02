import { page } from "@schema"
import { describe, expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { Browser } from "../../test/browser"
import { clientOf, commentOn } from "../../test/client"
import { day as oneDay, now } from "../../test/clock"
import { addPage } from "../../test/openDay"
import { refusalOf } from "../../test/refusals"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { createSpace, getSpace } from "../spaces/spaces.functions"
import { pageSubject } from "../subjects"
import { createPage, deletePage, enterPage, savePage } from "./pages.functions"

const day = setUpOpenDay()

/** A sample page, which has words in its room before anyone opens it. */
const plan = "open-day-plan"
const yesterday = new Date(now.getTime() - oneDay)

const findPage = async (id: string) => (await db.select().from(page).where(eq(page.id, id)))[0]

const listsOf = async (browser: Browser) => {
  const answer = await browser.ask(() => getSpace())
  return answer.state === "in" ? answer.space.pages.map(({ id }) => id) : null
}

/** A time up to its minutes, since the clock runs while a test does. */
const minuteOf = (at: Date | undefined) => at?.toISOString().slice(0, 16)

const notWriter = { ok: false, message: "You can’t change this. Ask whoever started the space." }

describe("starting a page", () => {
  it("adds an empty one to the space, by whoever started it", async () => {
    const made = await day.grace.ask(() => createPage())

    expect(made).toEqual({ ok: true, value: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    const page = await findPage(made.ok ? made.value : "")
    expect(page).toMatchObject({ orgId: day.spaceId, title: "", words: "", changedBy: day.grace.id })
    expect(minuteOf(page?.changedAt)).toBe(minuteOf(now))
    expect(await listsOf(day.katherine)).toEqual([made.ok && made.value])
  })

  it("is for people who may write", async () => {
    expect(await day.alan.ask(() => createPage())).toEqual(notWriter)
    expect(await new Browser().ask(() => createPage())).toEqual({
      ok: false,
      message: "Sign in again to change this space."
    })
    expect(await listsOf(day.ada)).toEqual([])
  })
})

describe("bringing the lists up to date", () => {
  it("copies the page's title and words from its room, with who changed it and when", async () => {
    await addPage({ id: plan, changedAt: yesterday })

    await day.grace.ask(() => savePage({ data: { pageId: plan } }))

    const saved = await findPage(plan)
    expect(saved).toMatchObject({ title: "How we get through open day", changedBy: day.grace.id })
    expect(minuteOf(saved?.changedAt)).toBe(minuteOf(now))
    expect(saved?.words.split("\n").slice(0, 2)).toEqual([
      "Doors at ten, and nobody touches the big red switch, not even to show someone what it does. We still don’t know.",
      "Show them the moth"
    ])
  })

  it("leaves a page of another space, and one that's gone, alone", async () => {
    await addPage({ id: plan, title: "Theirs", changedAt: yesterday })
    await day.noor.ask(() => createSpace({ data: { name: "Night school" } }))

    await day.noor.ask(() => savePage({ data: { pageId: plan } }))
    await day.ada.ask(() => savePage({ data: { pageId: "gone" } }))

    expect(await findPage(plan)).toMatchObject({ title: "Theirs", changedAt: yesterday })
  })

  it("is for people who may write", async () => {
    await addPage({ id: plan, title: "Before" })

    await expect(day.alan.ask(() => savePage({ data: { pageId: plan } }))).rejects.toThrow("You can’t change this.")
    expect(await findPage(plan)).toMatchObject({ title: "Before" })
  })
})

describe("deleting a page", () => {
  it("takes its comments with it, and nobody can open it any more", async () => {
    await addPage({ id: plan })
    await addPage({ id: "open-day-sign" })
    await commentOn(day.alan, plan, "Doors at ten", "Ten or half past?")
    await commentOn(day.alan, "open-day-sign", "Welcome", "Louder.")

    expect(await day.grace.ask(() => deletePage({ data: { pageId: plan } }))).toEqual({ ok: true, value: null })

    expect(await listsOf(day.ada)).toEqual(["open-day-sign"])
    expect(
      await refusalOf(clientOf(day.ada).collaboration.connect({ subjectType: "page", subjectId: plan, tab: "test" }))
    ).toBe("FORBIDDEN")
    // Back under the same id, it has none of the comments it had.
    await addPage({ id: plan })
    const threadsOn = async (id: string) =>
      (await clientOf(day.ada).comments.listThreads(pageSubject(id))).threads.length
    expect([await threadsOn(plan), await threadsOn("open-day-sign")]).toEqual([0, 1])
  })

  it("is for people who may write, in their own space", async () => {
    await addPage({ id: plan })
    await day.noor.ask(() => createSpace({ data: { name: "Night school" } }))

    expect(await day.alan.ask(() => deletePage({ data: { pageId: plan } }))).toEqual(notWriter)
    expect(await day.noor.ask(() => deletePage({ data: { pageId: plan } }))).toEqual({ ok: true, value: null })
    expect(await listsOf(day.ada)).toEqual([plan])
  })

  it("puts the page back in the lists when its text can't be deleted, so they can try again", async () => {
    await addPage({ id: plan, title: "Plan", changedAt: yesterday })
    const before = await findPage(plan)
    vi.spyOn(day.site.pageRooms, "getByName").mockImplementationOnce(() => {
      throw new Error("The room didn’t answer.")
    })

    await expect(day.ada.ask(() => deletePage({ data: { pageId: plan } }))).rejects.toThrow("The room didn’t answer.")

    expect(await findPage(plan)).toEqual(before)
    expect(await day.ada.ask(() => deletePage({ data: { pageId: plan } }))).toEqual({ ok: true, value: null })
    expect(await listsOf(day.ada)).toEqual([])
  })
})

describe("coming to a page by its link", () => {
  it("opens the space it's in, when that's another one of theirs", async () => {
    await addPage({ id: plan })
    await day.ada.ask(() => createSpace({ data: { name: "Bletchley" } }))
    expect(await listsOf(day.ada)).toEqual([])

    expect(await day.ada.ask(() => enterPage({ data: { pageId: plan } }))).toBe(true)
    expect(await listsOf(day.ada)).toEqual([plan])
  })

  it("doesn't let in anyone from outside", async () => {
    await addPage({ id: plan })

    expect(await day.noor.ask(() => enterPage({ data: { pageId: plan } }))).toBe(false)
    expect(await new Browser().ask(() => enterPage({ data: { pageId: plan } }))).toBe(false)
    expect(await day.ada.ask(() => enterPage({ data: { pageId: "gone" } }))).toBe(false)
  })
})
