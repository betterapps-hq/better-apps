// The space's own screen: what's being written now, every page, and who's here.
import { mentionToken } from "@better-apps/mentions"
import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { commentOn } from "../../test/client"
import { day as oneDay, hour, minute, now, pass } from "../../test/clock"
import { openElsewhere } from "../../test/elsewhere"
import { addPage } from "../../test/openDay"
import { main, openPage, press, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { finishWork } from "../../test/site"
import { user } from "../../test/user"
import { createPage } from "../pages/pages.functions"
import { removePerson } from "../spaces/spaces.functions"

const day = setUpOpenDay()

const ago = (ms: number) => new Date(now.getTime() - ms)

/** The card of a page under "More pages", by its title. */
const cardOf = async (title: string) =>
  wordsIn(
    await within(await screen.findByRole("region", { name: "More pages" })).findByRole("link", {
      name: new RegExp(`^${title}`)
    })
  )

/** The title over the page at the top. The page's own text can have it too. */
const titleIn = (card: Element) => card.querySelector("h2.live-title")?.textContent

describe("a space without pages", () => {
  it("starts one, and opens it", async () => {
    const { path } = await openPage("/", day.grace)
    expect(screen.getByText("Start one, then invite people to write it with you.")).toBeDefined()

    await press("New page", main())

    await waitFor(() => expect(path()).toMatch(/^\/pages\/[0-9a-f-]{36}$/))
    expect(await screen.findByRole("textbox", { name: "Page" })).toBeDefined()
  })

  it("starts only one when its button is pressed twice", async () => {
    const { path } = await openPage("/", day.grace)
    const button = await main().findByRole("button", { name: "New page" })

    await user.dblClick(button)
    await waitFor(() => expect(path()).toMatch(/^\/pages\//))
    await openPage("/", day.grace)

    expect(document.querySelectorAll(".page-links a")).toHaveLength(1)
  })

  it("only says so to someone who can't write", async () => {
    await openPage("/", day.alan)

    expect(screen.getByText("They show up here as soon as someone starts one.")).toBeDefined()
    expect(main().queryByRole("button", { name: "New page" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull()
  })
})

describe("the page at the top", () => {
  it("is the last one that changed while nobody writes", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day", changedAt: ago(2 * oneDay) })
    await addPage({
      id: "open-day-sign",
      title: "The sign for the door",
      changedAt: ago(4 * hour),
      changedBy: day.alan.id
    })

    await openPage("/", day.ada)

    const card = await screen.findByRole("region", { name: "Changed last" })
    expect(titleIn(card)).toBe("The sign for the door")
    expect(await within(card).findByText("Welcome. Please don’t touch the big red switch.")).toBeDefined()
    expect(within(card).getByText(/^Alan changed this/).textContent).toBe("Alan changed this 4 hours ago")
    expect(within(card).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/pages/open-day-sign")
  })

  it("is the one that's being written, with each word as it's written", async () => {
    await addPage({ id: "open-day-sign", title: "The sign for the door", changedAt: ago(minute) })
    await addPage({ id: "open-day-order", title: "Running order", changedAt: ago(oneDay) })
    await openPage("/", day.ada)
    await screen.findByRole("region", { name: "Changed last" })

    const grace = openElsewhere(day.grace, "open-day-order")
    await waitFor(() => expect(grace.status()).toBe("saved"))
    await act(async () => grace.goAfter("if Ada remembers"))

    const card = await screen.findByRole("region", { name: "Being written now" })
    expect(titleIn(card)).toBe("Running order")
    expect(within(card).getByText("Grace is writing")).toBeDefined()
    await act(async () => grace.write(", and she won’t"))
    expect(await within(card).findByText("Noon: sandwiches, if Ada remembers, and she won’t.")).toBeDefined()
    await waitFor(() => expect(card.querySelector(".caret-name")?.textContent).toBe("Grace"))

    await act(async () => grace.close())
    const after = await screen.findByRole("region", { name: "Changed last" })
    expect(titleIn(after)).toBe("The sign for the door")
  })
})

describe("someone who's away", () => {
  it("isn't writing anymore, so the last page that changed is at the top again", async () => {
    await addPage({ id: "open-day-sign", title: "The sign for the door", changedAt: ago(minute) })
    await addPage({ id: "open-day-order", title: "Running order", changedAt: ago(oneDay) })
    await openPage("/", day.ada)
    const grace = openElsewhere(day.grace, "open-day-order")
    await waitFor(() => expect(grace.status()).toBe("saved"))
    await act(async () => grace.goAfter("if Ada remembers"))
    await screen.findByRole("region", { name: "Being written now" })

    // Grace's tab stays open, and Grace does nothing in it.
    await act(async () => pass(6 * minute))

    expect(titleIn(await screen.findByRole("region", { name: "Changed last" }))).toBe("The sign for the door")
    expect(await cardOf("Running order")).toContain("Grace is reading")
  })
})

describe("the other pages", () => {
  it("are joined by a new one, which opens", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    const { path } = await openPage("/", day.grace)
    const more = await screen.findByRole("region", { name: "More pages" })
    expect(within(more).getByText("This is the space’s only page so far.")).toBeDefined()

    await press("New page", within(more))

    await waitFor(() => expect(path()).toMatch(/^\/pages\/[0-9a-f-]{36}$/))
    expect(await screen.findByRole("textbox", { name: "Page" })).toBeDefined()
  })

  it("say who's in them, or who changed them last and when", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    await addPage({ id: "open-day-order", title: "Running order", words: "Ten: doors open", changedAt: ago(oneDay) })
    await addPage({ id: "open-day-sign", changedAt: ago(3 * oneDay), changedBy: null })
    await openPage("/", day.ada)

    expect(await cardOf("Running order")).toBe("Running orderTen: doors openChanged yesterdayAda Lovelace")
    expect(await cardOf("Untitled page")).toBe("Untitled pageNothing written yet.Changed on Saturday")

    openElsewhere(day.alan, "open-day-order")
    await waitFor(async () =>
      expect(await cardOf("Running order")).toBe("Running orderTen: doors openAlan is readingAlan Turing")
    )
    openElsewhere(day.katherine, "open-day-order")
    await waitFor(async () => expect(await cardOf("Running order")).toContain("2 people reading"))
  })

  it("say who's writing in one while others write in the page at the top", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    await addPage({ id: "open-day-order", title: "Running order", changedAt: ago(oneDay) })
    await openPage("/", day.ada)
    const grace = openElsewhere(day.grace, "open-day-plan")
    const dorothy = openElsewhere(day.dorothy, "open-day-order")
    await waitFor(() => expect([grace.status(), dorothy.status()]).toEqual(["saved", "saved"]))

    await act(async () => {
      grace.goAfter("Doors at ten")
      dorothy.goAfter("Eleven")
    })

    await waitFor(async () => expect(await cardOf("Running order")).toContain("Dorothy is writing"))
  })

  it("show up as soon as someone else starts one", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    await openPage("/", day.ada)
    expect(await screen.findByText("This is the space’s only page so far.")).toBeDefined()
    const grace = openElsewhere(day.grace)
    await screen.findByText("2 here now")

    await day.grace.ask(() => createPage())
    await act(async () => {
      grace.space.update({ revision: 1 })
      await pass(1500)
    })

    // The new one changed last, so it's at the top.
    expect(await cardOf("How we get through open day")).toContain("Changed just now")
  })
})

describe("mentions of the viewer", () => {
  it("show the last three, and lead to the rest", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    for (const words of ["Doors at ten", "Show them the moth", "Leave time for questions", "Say when to stop"]) {
      await commentOn(day.grace, "open-day-plan", words, `${mentionToken(day.ada.id)}, about “${words}”?`)
      await pass(1000)
    }
    await finishWork()

    await openPage("/", day.ada)

    const card = await screen.findByRole("region", { name: "Mentions" })
    expect(within(card).getAllByRole("listitem").map(wordsIn)).toEqual([
      "New. Grace wrote @Ada, about “Say when to stop”?How we get through open day1 min",
      "New. Grace wrote @Ada, about “Leave time for questions”?How we get through open day1 min",
      "New. Grace wrote @Ada, about “Show them the moth”?How we get through open day1 min"
    ])
    expect(within(card).getByRole("link", { name: "See all" }).getAttribute("href")).toBe("/mentions")
  })
})

describe("who's here", () => {
  it("counts everyone who has the space open", async () => {
    await addPage({ id: "open-day-plan" })
    await openPage("/", day.ada)
    expect(await screen.findByText("1 here now")).toBeDefined()

    openElsewhere(day.grace)
    openElsewhere(day.dorothy, "open-day-plan")

    expect(await screen.findByText("3 here now")).toBeDefined()
    const faces = screen.getByRole("list", { name: "Here now" })
    expect(within(faces).getAllByRole("listitem").map(wordsIn).toSorted()).toEqual([
      "Ada Lovelace (you)",
      "Dorothy Vaughan",
      "Grace Hopper"
    ])
  })

  it("turns someone out as soon as they're removed", async () => {
    const { path } = await openPage("/", day.grace)
    await screen.findByText("1 here now")

    await day.ada.ask(() => removePerson({ data: { userId: day.grace.id } }))

    expect(await screen.findByText("You’re no longer in Open day")).toBeDefined()
    expect(path()).toBe("/new-space")
  })
})
