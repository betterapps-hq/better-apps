// Writing a page together: who sees what and when, what a lost connection does, and who may write.
import { page } from "@schema"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { day as oneDay, now, second } from "../../test/clock"
import { goAfter, pageText, pressKey, select, type } from "../../test/editing"
import { openElsewhere } from "../../test/elsewhere"
import { addPage, signUp } from "../../test/openDay"
import { closePage, follow, main, openPage, pickFrom, press, wait } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { network } from "../../test/workers/sockets"
import { createPage, deletePage } from "../pages/pages.functions"
import { isWriting } from "../people/person"
import { createSpace, removePerson, setRole } from "../spaces/spaces.functions"

const day = setUpOpenDay()

/** What the page says about whether it's saved. */
const saying = () => document.querySelector(".text-status")?.textContent

/** Opens a sample page as someone, with Grace in it too. */
async function openTogether(who = day.ada, path = "/pages/open-day-sign") {
  await addPage({ id: "open-day-sign", title: "The sign for the door", changedAt: new Date(now.getTime() - oneDay) })
  const grace = openElsewhere(day.grace, "open-day-sign")
  const opened = await openPage(path, who)
  const text = await pageText()
  await waitFor(() => expect(grace.status()).toBe("saved"))
  return { ...opened, text, grace }
}

/** What the lists have of a page. */
const listed = async (id: string) => {
  const [row] = await db.select().from(page).where(eq(page.id, id))
  return row && { title: row.title, words: row.words, changedAt: row.changedAt, changedBy: row.changedBy }
}

describe("two people in a page", () => {
  it("see each other's words as they're written, in the middle of the same sentence too", async () => {
    const { text, grace } = await openTogether()

    await goAfter(text, "Please don’t")
    await type(text, " ever")
    await waitFor(() => expect(grace.sees().words).toContain("Please don’t ever touch the big red switch."))
    grace.goAfter("big red")
    grace.write(", shiny")
    await waitFor(() => expect(text.textContent).toContain("Please don’t ever touch the big red, shiny switch."))
    // Ada's caret stayed after their own word.
    await type(text, ", ever")

    await waitFor(() =>
      expect(grace.sees().words).toContain("Please don’t ever, ever touch the big red, shiny switch.")
    )
  })

  it("can each take out what the other wrote", async () => {
    const { text, grace } = await openTogether()

    await select(text, "Welcome. ")
    await pressKey(text, "Backspace")
    grace.erase("big red ")

    await waitFor(() => expect(text.textContent).toContain("Please don’t touch the switch."))
    await waitFor(() => expect(grace.sees().words).toMatch(/^Please don’t touch the switch\./))
  })

  it("undo only what they wrote themselves", async () => {
    const { text, grace } = await openTogether()
    await goAfter(text, "Welcome")
    await type(text, " in")
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\./))
    grace.goAfter("switch")
    grace.write(", please")
    await waitFor(() => expect(text.textContent).toContain("switch, please."))

    await pressKey(text, "Control+z")

    await waitFor(() =>
      expect(grace.sees().words).toMatch(/^Welcome\. Please don’t touch the big red switch, please\./)
    )
  })
})

describe("what's written", () => {
  it("is saved once the page's room has it, and says so only when that takes a while", async () => {
    const { text } = await openTogether()
    expect(saying()).toBe("Saved")
    await goAfter(text, "Welcome")

    await type(text, " in")
    await wait(300)
    expect(saying()).toBe("Saved")

    network.pullTheCable()
    await type(text, "side")
    await wait(1500)
    expect(saying()).toBe("Saving…")
  })

  it("is in the lists a moment later, with who wrote it", async () => {
    const { text, grace } = await openTogether()
    await goAfter(text, "The sign for the door")
    await type(text, "s")
    await goAfter(text, "Welcome")
    await type(text, " in")
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in/))
    expect((await listed("open-day-sign"))?.title).toBe("The sign for the door")

    await wait(3000)

    await waitFor(async () =>
      expect(await listed("open-day-sign")).toMatchObject({
        title: "The sign for the doors",
        words: expect.stringMatching(/^Welcome in\. Please don’t touch the big red switch\.\n/) as string,
        changedBy: day.ada.id
      })
    )
    expect((await listed("open-day-sign"))?.changedAt.getTime()).toBeGreaterThanOrEqual(now.getTime())
    await waitFor(() => expect(document.title).toBe("The sign for the doors | Better Pages"))
    // Everyone else in the space hears that the lists changed.
    await waitFor(() => expect(grace.others("space")).toMatchObject([{ metadata: { revision: 1 } }]))
  })

  it("is in the lists as soon as whoever wrote it leaves the page", async () => {
    const { text } = await openTogether()
    await goAfter(text, "Welcome")
    await type(text, " in")
    // The room has it, and the lists don't yet.
    await wait(second)
    expect((await listed("open-day-sign"))?.words).toBe("")

    await follow(/^Open day/)

    await waitFor(async () => expect((await listed("open-day-sign"))?.words).toMatch(/^Welcome in\./))
  })

  it("is in the lists when the tab closes", async () => {
    const { text } = await openTogether()
    await goAfter(text, "Welcome")
    await type(text, " in")
    await wait(second)

    act(() => void window.dispatchEvent(new Event("pagehide")))

    await waitFor(async () => expect((await listed("open-day-sign"))?.words).toMatch(/^Welcome in\./))
  })

  it("stays there for whoever opens the page after everyone has left", async () => {
    const { text, grace } = await openTogether()
    await goAfter(text, "Welcome")
    await type(text, " in")
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\./))
    grace.close()
    closePage()
    await wait(second)
    day.site.pageRooms.sleep()

    await openPage("/pages/open-day-sign", day.katherine)

    expect((await pageText()).textContent).toContain("Welcome in. Please don’t touch the big red switch.")
  })
})

describe("a connection that's lost", () => {
  it("says so once it lasts, takes what's written, and sends that when it's back", async () => {
    const { text, grace } = await openTogether()
    network.pullTheCable()
    await goAfter(text, "Welcome")
    await type(text, " in")

    // The computer hears nothing about it: the room doesn't answer for three seconds.
    await wait(5000)
    expect(saying()).toBe("Reconnecting…")
    expect(screen.getByText("Connection lost. Reconnecting…")).toBeDefined()
    expect(grace.sees().words).toMatch(/^Welcome\. /)

    network.putTheCableBack()
    fireEvent(window, new Event("online"))
    await waitFor(() => expect(saying()).toBe("Saved"))
    // Grace's tab lost its connection too, and finds that out by itself.
    await wait(15_000)
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\. /))
    expect(screen.queryByText("Connection lost. Reconnecting…")).toBeNull()
  })

  it("brings what everyone else wrote in the meantime", async () => {
    await addPage({ id: "open-day-sign", title: "The sign for the door" })
    await openPage("/pages/open-day-sign", day.ada)
    const text = await pageText()
    network.pullTheCable()
    await wait(15_000)
    expect(saying()).toBe("Reconnecting…")

    network.putTheCableBack()
    const grace = openElsewhere(day.grace, "open-day-sign")
    await waitFor(() => expect(grace.status()).toBe("saved"))
    grace.goAfter("Welcome")
    grace.write(" back")

    await wait(15_000)
    await waitFor(() => expect(text.textContent).toContain("Welcome back."))
  })

  it("keeps the editor open through a release, saves a pending edit once and shares selections again", async () => {
    const { text, grace } = await openTogether()
    await goAfter(text, "Welcome")
    const fetch = day.ada.fetch
    let failures = 0
    const unavailable = vi.spyOn(day.ada, "fetch").mockImplementation(async (address, init) => {
      if (String(address).endsWith("/tickets")) {
        failures++
        return new Response("Service unavailable", { status: 503 })
      }
      return fetch(address, init)
    })
    try {
      network.closeConnections()
      await type(text, " back")
      await wait(3000)
      expect(failures).toBeGreaterThan(0)
      expect(saying()).toBe("Reconnecting…")
      expect(screen.getByRole("textbox", { name: "Page" })).toBe(text)
      expect(text.textContent).toContain("Welcome back.")
      expect(grace.sees().words).toMatch(/^Welcome\. /)
    } finally {
      unavailable.mockRestore()
    }
    await wait(15000)
    await waitFor(() => expect(saying()).toBe("Saved"))
    expect(screen.getByRole("textbox", { name: "Page" })).toBe(text)
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome back\. /))
    await select(text, "back")
    await waitFor(() => expect(grace.wordsOf("Ada Lovelace")).toBe("back"))
  })

  it("comes back by itself after the site was updated, without a word about it", async () => {
    const { text, grace } = await openTogether()

    network.closeConnections()
    await goAfter(text, "Welcome")
    await type(text, " in")

    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\. /))
    expect(screen.queryByText("Connection lost. Reconnecting…")).toBeNull()
  })

  it("has the browser ask before the tab closes with words that nobody else has", async () => {
    const { text } = await openTogether()
    // The browser asks when anything on the page has stopped the event.
    const isAsked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
    await goAfter(text, "Welcome")
    await waitFor(() => expect(isAsked()).toBe(false))

    network.pullTheCable()
    await type(text, " in")
    expect(isAsked()).toBe(true)

    network.putTheCableBack()
    await wait(15_000)
    await waitFor(() => expect(isAsked()).toBe(false))
  })

  it("still sends what was written after someone went to another screen", async () => {
    const { text, grace, path } = await openTogether()
    network.pullTheCable()
    await goAfter(text, "Welcome")
    await type(text, " in")
    await follow(/^Open day/)
    await waitFor(() => expect(path()).toBe("/"))

    network.putTheCableBack()
    await wait(15_000)

    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\. /))
    await waitFor(async () => expect((await listed("open-day-sign"))?.words).toMatch(/^Welcome in\./))
  })
})

describe("a new page", () => {
  it("starts with its title, where the caret is", async () => {
    const answer = await day.ada.ask(() => createPage())
    const id = answer.ok ? answer.value : ""
    const { router } = await openPage(`/pages/${id}`, day.ada)
    const text = await pageText()
    await waitFor(() => expect(document.activeElement).toBe(text))
    expect(document.title).toBe("Untitled page | Better Pages")

    await type(text, "Who brings what")
    await pressKey(text, "Enter")
    await type(text, "Ada brings the cake.")
    await wait(3000)

    await waitFor(async () =>
      expect(await listed(id)).toMatchObject({ title: "Who brings what", words: "Ada brings the cake." })
    )
    await waitFor(() => expect(router.state.isLoading).toBe(false))
    expect(document.title).toBe("Who brings what | Better Pages")
  })
})

describe("who may write", () => {
  it.each(["alan", "katherine"] as const)(
    "doesn't let %s change a word, whatever their browser sends",
    async (name) => {
      const { text, grace } = await openTogether(day[name])
      expect(text.isContentEditable || text.getAttribute("contenteditable") === "true").toBe(false)
      expect(saying()).toBe("")
      expect(screen.queryByRole("button", { name: "More" })).toBeNull()
      expect(screen.queryByRole("button", { name: "Invite" })).toBeNull()

      const intruder = openElsewhere(day[name], "open-day-sign")
      await waitFor(() => expect(intruder.status()).toBe("saved"))
      intruder.goAfter("Welcome")
      intruder.write(" to nowhere")
      await wait(second)

      expect(intruder.sees().words).toMatch(/^Welcome to nowhere\./)
      expect(grace.sees().words).toMatch(/^Welcome\. /)
      expect(text.textContent).toContain("Welcome. ")
    }
  )

  it("lets someone write as soon as they're allowed to, with the page open", async () => {
    const { text, grace } = await openTogether(day.alan)
    expect(text.getAttribute("contenteditable")).toBe("false")

    await day.ada.ask(() => setRole({ data: { userId: day.alan.id, role: "writer" } }))
    await act(async () => grace.space.update({ revision: 1 }))

    await waitFor(async () => expect((await pageText()).getAttribute("contenteditable")).toBe("true"))
    const now = await pageText()
    await goAfter(now, "Welcome")
    await type(now, " in")
    await waitFor(() => expect(grace.sees().words).toMatch(/^Welcome in\. /))
  })

  it("shows the authorized text and later edits after rejecting an offline change", async () => {
    await addPage({ id: "open-day-sign", title: "The sign for the door" })
    await openPage("/pages/open-day-sign", day.grace)
    const editor = await pageText()
    await goAfter(editor, "Welcome")
    network.pullTheCable()
    await type(editor, " offline")
    expect(editor.textContent).toContain("Welcome offline")
    network.putTheCableBack()
    await day.ada.ask(() => setRole({ data: { userId: day.grace.id, role: "viewer" } }))
    network.closeConnections()
    await wait(3500)
    await waitFor(async () => expect((await pageText()).getAttribute("contenteditable")).toBe("false"))
    expect((await pageText()).textContent).toContain("Welcome.")
    const ada = openElsewhere(day.ada, "open-day-sign")
    await waitFor(() => expect(ada.status()).toBe("saved"))
    ada.goAfter("Welcome")
    ada.write(" back")
    await waitFor(async () => expect((await pageText()).textContent).toContain("Welcome back."))
  })

  it("stops someone who isn't allowed to anymore, who then only reads for everyone else too", async () => {
    await addPage({ id: "open-day-sign", title: "The sign for the door" })
    await openPage("/pages/open-day-sign", day.grace)
    const ada = openElsewhere(day.ada)
    await goAfter(await pageText(), "Welcome")
    const writers = () => ada.others("space").filter(isWriting)
    await waitFor(() => expect(writers()).toHaveLength(1))

    await day.ada.ask(() => setRole({ data: { userId: day.grace.id, role: "viewer" } }))

    await waitFor(async () => expect((await pageText()).getAttribute("contenteditable")).toBe("false"))
    await wait(3000)
    expect(ada.others("space")).toMatchObject([{ name: "Grace Hopper", status: "present" }])
    expect(writers()).toEqual([])
  })

  it("takes the page away from someone who's removed", async () => {
    const { path } = await openTogether(day.alan)

    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))
    await wait(3000)

    expect(await screen.findByText("You’re no longer in Open day")).toBeDefined()
    expect(path()).toBe("/new-space")
  })
})

describe("the page's own menu", () => {
  it("copies the page's address", async () => {
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    await openTogether()

    await pickFrom("More", "Copy link to page")

    expect(await screen.findByText("Link copied")).toBeDefined()
    expect(copied).toHaveBeenCalledWith("https://pages.localhost/pages/open-day-sign")
  })

  it("deletes the page for everyone, after asking", async () => {
    const { path, grace } = await openTogether()

    await pickFrom("More", "Delete page")
    expect(await screen.findByRole("alertdialog", { name: "Delete “The sign for the door”?" })).toBeDefined()
    await press("Cancel")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await listed("open-day-sign")).toBeDefined()

    await pickFrom("More", "Delete page")
    await press("Delete page")

    expect(await screen.findByText("Page deleted")).toBeDefined()
    expect(path()).toBe("/")
    expect(await listed("open-day-sign")).toBeUndefined()
    await waitFor(() => expect(grace.status()).toBe("refused"))
    expect(await main().findByText("No pages yet")).toBeDefined()
  })

  it("keeps the page when that didn't go through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { path } = await openTogether()
    await pickFrom("More", "Delete page")
    await screen.findByRole("alertdialog")
    network.pullTheCable()

    await press("Delete page")

    expect(await screen.findByText("That didn’t go through. Check your connection and try again.")).toBeDefined()
    expect(path()).toBe("/pages/open-day-sign")
    network.putTheCableBack()
    expect(await listed("open-day-sign")).toBeDefined()
  })
})

describe("a page that isn't there", () => {
  it("says so when someone deletes it while it's open", async () => {
    await openTogether(day.katherine)

    await day.grace.ask(() => deletePage({ data: { pageId: "open-day-sign" } }))

    expect(await screen.findByText("You can’t open this page")).toBeDefined()
    expect(screen.getByRole("link", { name: "Go to your pages" }).getAttribute("href")).toBe("/")
  })

  it("says so at an address without one", async () => {
    await openPage("/pages/never-written", day.ada)

    expect(screen.getByText("There’s no page here")).toBeDefined()
  })

  it("says the same of a page in a space someone isn't in", async () => {
    await addPage({ id: "open-day-sign" })
    await day.noor.ask(() => createSpace({ data: { name: "Night school" } }))

    await openPage("/pages/open-day-sign", day.noor)

    expect(screen.getByText("There’s no page here")).toBeDefined()
  })

  it("goes to another space of the viewer's own for a page in it", async () => {
    const mary = await signUp("Mary Jackson", "mary@example.com")
    await mary.fetch(day.links.writer)
    const { joinSpace, getSpace } = await import("../spaces/spaces.functions")
    await mary.ask(() => joinSpace({ data: { spaceId: day.spaceId } }))
    await mary.ask(() => createSpace({ data: { name: "Night school" } }))
    await addPage({ id: "open-day-sign", title: "The sign for the door" })
    expect(await mary.ask(() => getSpace())).toMatchObject({ space: { name: "Night school" } })

    const { wentTo } = await openPage("/pages/open-day-sign", mary)

    await waitFor(() => expect(wentTo).toEqual(["/pages/open-day-sign"]))
    expect(await mary.ask(() => getSpace())).toMatchObject({ space: { name: "Open day" } })
  })
})
