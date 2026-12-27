// What's around every screen: the sidebar or a phone's tabs, search, the menus, and what shows when something is wrong.
import { mentionToken } from "@better-apps/mentions"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { commentOn } from "../../test/client"
import { minute, now, pass } from "../../test/clock"
import { openElsewhere } from "../../test/elsewhere"
import { addPage } from "../../test/openDay"
import { click, findItem, follow, main, openPage, pickFrom, press, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { finishWork } from "../../test/site"
import { network } from "../../test/workers/sockets"
import { deletePage } from "../pages/pages.functions"
import { getAccount } from "../session/account.functions"
import { createSpace, getSpace, markMentionsSeen, openSpace, removePerson } from "../spaces/spaces.functions"

const day = setUpOpenDay()

/** The menu beside the screen. The phone's tabs have the same name and are second. */
const sidebar = () => within(screen.getAllByRole("navigation", { name: "Main" })[0] as HTMLElement)
const tabs = () => within(screen.getAllByRole("navigation", { name: "Main" })[1] as HTMLElement)

/** Has Grace mention someone in a comment on a sample page. */
async function mention(who: { id: string }, words = "sandwiches", rest = " can you bring these?") {
  const { thread } = await commentOn(day.grace, "open-day-order", words, `${mentionToken(who.id)}${rest}`)
  await finishWork()
  return thread
}

describe("the sidebar", () => {
  it("has every page, with who's in it", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await addPage({ id: "open-day-new", changedAt: new Date(now.getTime() - minute) })
    await openPage("/", day.ada)
    openElsewhere(day.grace, "open-day-order")

    const pages = [...document.querySelectorAll(".page-links a")]
    expect(pages.map((page) => page.textContent)).toEqual(["Running order", "Untitled page"])
    expect(pages.map((page) => page.getAttribute("href"))).toEqual(["/pages/open-day-order", "/pages/open-day-new"])
    const people = await within(pages[0] as HTMLElement).findByRole("list", { name: "Has it open" })
    await waitFor(() => expect(wordsIn(people)).toMatch(/Grace Hopper$/))
  })

  it("starts a page for someone who may write, and doesn't offer it to others", async () => {
    const { path } = await openPage("/", day.grace)
    await press("New page", sidebar())
    await waitFor(() => expect(path()).toMatch(/^\/pages\//))

    await openPage("/", day.alan)
    expect(sidebar().queryByRole("button", { name: "New page" })).toBeNull()
  })
})

describe("mentions", () => {
  it("are counted until they've been looked at", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    const thread = await mention(day.ada)
    const { router } = await openPage("/", day.ada)
    expect(sidebar().getByText(/^1/).textContent).toBe("1 new")
    expect(tabs().getByRole("link", { name: /^Mentions/ }).textContent).toBe("Mentions 1 new")

    await follow("Mentions", sidebar())
    const link = await main().findByRole("link", { name: /can you bring these/ })
    expect(link.textContent).toContain("New. Grace wrote @Ada can you bring these?Running order")
    expect(link.getAttribute("href")).toBe(`/pages/open-day-order?thread=${thread.id}`)
    await follow("Home", sidebar())

    await waitFor(() => expect(sidebar().queryByText(/^1/)).toBeNull())
    await act(async () => router.navigate({ to: "/mentions" }))
    expect((await main().findByRole("link", { name: /can you bring these/ })).textContent).not.toContain("New.")
  })

  it("lead to the comment", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await mention(day.ada)
    await openPage("/mentions", day.ada)

    await follow(/can you bring these/, main())

    expect(await screen.findByRole("article", { name: "Thread about “sandwiches”" })).toBeDefined()
  })

  it("stay new in one space when someone looks at those of another", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await mention(day.ada)
    const openDayId = day.spaceId
    await day.ada.ask(() => createSpace({ data: { name: "Winter workshop" } }))
    await day.ada.ask(() => markMentionsSeen())

    await day.ada.ask(() => openSpace({ data: { spaceId: openDayId } }))
    await openPage("/", day.ada)

    expect(sidebar().getByText(/^1/).textContent).toBe("1 new")
  })

  it("stay readable after whoever wrote them has left", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await mention(day.ada)
    await day.ada.ask(() => removePerson({ data: { userId: day.grace.id } }))

    await openPage("/mentions", day.ada)

    const link = main().getByRole("link", { name: /can you bring these/ })
    expect(wordsIn(link)).toContain("New. Someone wrote @Ada can you bring these?Running order")
  })

  it("go with the page they were on", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await mention(day.ada)
    await day.ada.ask(() => deletePage({ data: { pageId: "open-day-order" } }))
    await finishWork()

    await openPage("/mentions", day.ada)

    expect(screen.getByText("Nobody has mentioned you yet")).toBeDefined()
    expect(sidebar().queryByText(/new$/)).toBeNull()
  })

  it("explain themselves before there are any", async () => {
    await openPage("/mentions", day.ada)

    expect(screen.getByText("Nobody has mentioned you yet")).toBeDefined()
    expect(document.title).toBe("Mentions | Better Pages")
  })
})

describe("search", () => {
  const results = () => screen.queryAllByRole("option").map((option) => wordsIn(option))

  it("finds pages by their words, from anywhere, and opens one", async () => {
    await addPage({ id: "open-day-order", title: "Running order", words: "Ten: doors open.\nNoon: sandwiches." })
    await addPage({ id: "open-day-plan", title: "How we get through open day", words: "Doors at ten" })
    const { path } = await openPage("/", day.ada)

    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    const field = await screen.findByRole("combobox", { name: "Search" })
    expect(results()).toHaveLength(2)
    fireEvent.change(field, { target: { value: "sandw" } })
    await waitFor(() => expect(results()).toEqual(["Running orderNoon: sandwiches."]))
    fireEvent.keyDown(field, { key: "Enter" })

    await waitFor(() => expect(path()).toBe("/pages/open-day-order"))
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull())
  })

  it("says so when no page has the words, and starts over the next time", async () => {
    await addPage({ id: "open-day-order", title: "Running order", words: "Ten: doors open." })
    await openPage("/", day.ada)
    await press("Search", sidebar())
    const field = await screen.findByRole("combobox", { name: "Search" })
    fireEvent.change(field, { target: { value: "kettle" } })
    expect(await screen.findByText("No page has “kettle” in it.")).toBeDefined()

    fireEvent.keyDown(field, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull())
    await press("Search", tabs())

    expect(await screen.findByRole("option", { name: /Running order/ })).toBeDefined()
  })

  it("leaves other shortcuts with K alone", async () => {
    await openPage("/", day.ada)

    fireEvent.keyDown(window, { key: "k" })
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, altKey: true })

    expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull()
  })
})

describe("the space's menu", () => {
  it("goes to another space, with a full load so nothing of this one stays", async () => {
    await day.grace.ask(() => createSpace({ data: { name: "Winter workshop" } }))
    const { wentTo } = await openPage("/", day.grace)
    expect(screen.getAllByRole("button", { name: /^Space: Winter workshop/ }).length).toBeGreaterThan(0)

    await press(/^Space: Winter workshop/)
    click(await findItem("Winter workshop"))
    expect(wentTo).toEqual([])
    await press(/^Space: Winter workshop/)
    click(await findItem("Open day"))

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await day.grace.ask(() => getSpace())).toMatchObject({ space: { name: "Open day" } })
  })

  it("starts a space for someone with an account, and not for a guest", async () => {
    const { path } = await openPage("/", day.ada)
    await pickFrom(/^Space: Open day/, "Start a space")
    await waitFor(() => expect(path()).toBe("/new-space"))
    expect(await screen.findByRole("link", { name: "Back to your pages" })).toBeDefined()

    await openPage("/", day.dorothy)
    await press(/^Space: Open day/)
    await findItem("Open day")
    expect(screen.queryByRole("menuitem", { name: "Start a space" })).toBeNull()
  })
})

describe("someone's own menu", () => {
  it("signs them out, with a full load", async () => {
    const { wentTo } = await openPage("/", day.ada)

    await pickFrom(/^Account: Ada Lovelace/, "Sign out")

    await waitFor(() => expect(wentTo).toEqual(["/sign-in"]))
    expect(await day.ada.ask(() => getAccount())).toBeNull()
  })

  it("says so when signing out didn't work, and they still are", async () => {
    const { wentTo } = await openPage("/", day.ada)
    await press(/^Account: Ada Lovelace/)
    network.pullTheCable()
    click(await findItem("Sign out"))

    expect(await screen.findByText("That didn’t go through. Check your connection and try again.")).toBeDefined()
    expect(wentTo).toEqual([])
    network.putTheCableBack()
    expect(await day.ada.ask(() => getAccount())).toMatchObject({ isGuest: false })
  })

  it("offers a guest an account", async () => {
    const { path } = await openPage("/", day.dorothy)

    await pickFrom(/^Account: Dorothy Vaughan/, "Create an account")

    await waitFor(() => expect(path()).toBe("/sign-up"))
  })
})

describe("on a phone", () => {
  it("the last tab has what the sidebar's menus have", async () => {
    const { wentTo } = await openPage("/", day.dorothy)
    await follow(/You$/, tabs())
    expect(await main().findByRole("heading", { level: 1, name: "Dorothy Vaughan" })).toBeDefined()
    expect(main().getByText("Guest")).toBeDefined()
    expect(main().getByRole("button", { name: /^Space: Open day/ })).toBeDefined()
    expect(main().getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe("/sign-up")

    await press("Sign out", main())

    await waitFor(() => expect(wentTo).toEqual(["/sign-in"]))
  })

  it("someone with an account has their email there", async () => {
    await openPage("/you", day.ada)

    expect(main().getByText("ada@example.com")).toBeDefined()
    expect(main().queryByRole("link", { name: "Create an account" })).toBeNull()
  })
})

describe("the appearance", () => {
  it("is the one that's picked, and still is when the site is opened again", async () => {
    await openPage("/you", day.ada)
    const html = document.documentElement
    expect(html.classList.contains("dark")).toBe(false)

    await press("Dark", main())
    await waitFor(() => expect(html.classList.contains("dark")).toBe(true))
    expect(main().getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")).toBe("true")

    html.classList.remove("dark")
    await openPage("/you", day.ada)
    await waitFor(() => expect(html.classList.contains("dark")).toBe(true))
    await press("Light", main())
    await waitFor(() => expect(html.classList.contains("dark")).toBe(false))
  })
})

describe("the appearance of a page that's open", () => {
  it("is in a menu at its top", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await openPage("/pages/open-day-order", day.ada)

    await pickFrom("Appearance", "Dark")
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))
    await pickFrom("Appearance", "System")

    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false))
  })
})

describe("a screen that can't load", () => {
  it("says so, and works again when the connection does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    network.pullTheCable()
    await openPage("/", day.ada)
    expect((await screen.findByRole("alert")).textContent).toContain("This didn’t load")

    network.putTheCableBack()
    await press("Try again")

    expect(await screen.findByText("Start one, then invite people to write it with you.")).toBeDefined()
  })
})

describe("an address with nothing at it", () => {
  it("says so, and leads back to the pages", async () => {
    await openPage("/nowhere", day.ada)

    expect(screen.getByText("There’s no page here")).toBeDefined()
    expect(screen.getByRole("link", { name: "Go to your pages" }).getAttribute("href")).toBe("/")
  })
})

describe("how long ago something was", () => {
  it("is kept up to date while the page is open", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await openPage("/", day.ada)
    const changed = await main().findByText(/^Ada changed this/)
    expect(changed.textContent).toBe("Ada changed this just now")

    await act(async () => pass(5 * minute))

    expect(changed.textContent).toBe("Ada changed this 5 minutes ago")
  })
})
