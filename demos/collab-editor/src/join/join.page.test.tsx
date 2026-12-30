// What's behind an invite link: the page as it's written, and the shortest way in for each visitor.
import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { Browser } from "../../test/browser"
import { clientOf } from "../../test/client"
import { openElsewhere } from "../../test/elsewhere"
import { addPage, changeLinks, linksOf } from "../../test/openDay"
import { fill, openPage, press, wordsIn } from "../../test/page"
import { refusalOf } from "../../test/refusals"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { network } from "../../test/workers/sockets"
import { getSpace, removePerson } from "../spaces/spaces.functions"
import { pageSubject } from "../subjects"

const day = setUpOpenDay()

const sheet = () => within(screen.getByRole("complementary", { name: "A page in this space" }))

/** Opens an invite link, as someone who got it in a message does. */
async function visit(link: string, browser: Browser = new Browser()) {
  const response = await browser.fetch(link)
  const to = new URL(response.headers.get("location") ?? "", link)
  return openPage(`${to.pathname}${to.search}`, browser)
}

const roleOf = async (browser: Browser) => {
  const answer = await browser.ask(() => getSpace())
  return answer.state === "in" ? answer.space.viewer.role : answer.state
}

describe("a visitor", () => {
  it("comes in with only a name", async () => {
    const { wentTo, browser } = await visit(day.links.writer)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Join Open day")
    expect(screen.getByText("Ada started this space. You can write as soon as you’re in.")).toBeDefined()

    await fill("Your name", "Mary Jackson")
    await press("Join as a guest")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    const answer = await browser.ask(() => getSpace())
    expect(answer).toMatchObject({
      state: "in",
      space: { name: "Open day", viewer: { name: "Mary Jackson", email: null, role: "writer" } }
    })
  })

  it("is told what each link lets them do", async () => {
    await visit(day.links.commenter)
    expect(screen.getByText("Ada started this space. You can comment as soon as you’re in.")).toBeDefined()
    await visit(day.links.viewer)
    expect(screen.getByText("Ada started this space. You can read every page as soon as you’re in.")).toBeDefined()
  })

  it("reads the page along while it's being written, and nobody sees them", async () => {
    await addPage({ id: "open-day-plan", title: "How we get through open day" })
    await addPage({ id: "open-day-order", title: "Running order" })
    const grace = openElsewhere(day.grace, "open-day-order")
    await waitFor(() => expect(grace.status()).toBe("saved"))
    await visit(day.links.writer)

    expect(await sheet().findByText("Grace is reading")).toBeDefined()
    expect(screen.getByRole("region", { name: "Already in there" }).textContent).toContain("Grace")
    await act(async () => grace.goAfter("if Ada remembers"))
    expect(await sheet().findByText("Grace is writing")).toBeDefined()
    await act(async () => grace.write(" the bread"))

    expect(await sheet().findByText("Noon: sandwiches, if Ada remembers the bread.")).toBeDefined()
    expect(sheet().queryByRole("textbox")).toBeNull()
    expect(grace.others("page")).toEqual([])
  })

  it("isn't told that someone writes who only reads", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    const katherine = openElsewhere(day.katherine, "open-day-order")
    await waitFor(() => expect(katherine.status()).toBe("saved"))
    await act(async () => katherine.goAfter("if Ada remembers"))

    await visit(day.links.writer)

    expect(await sheet().findByText("Katherine is reading")).toBeDefined()
  })

  it("sees only who's there while someone is", async () => {
    const katherine = openElsewhere(day.katherine)
    openElsewhere(day.grace)
    await waitFor(() => expect(katherine.others("space")).toHaveLength(1))

    await visit(day.links.writer)

    const there = within(screen.getByRole("list", { name: "Already in there" })).getAllByRole("listitem")
    expect(there.map(wordsIn)).toEqual(["Grace Hopper", "Katherine Johnson"])
  })

  it("can still come in when nobody can say who's there", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    vi.spyOn(day.site.peopleRooms, "get").mockImplementation(() => {
      throw new Error("The rooms don't answer.")
    })
    const { wentTo } = await visit(day.links.writer)
    expect(within(screen.getByRole("list", { name: "Who’s in it" })).getAllByRole("listitem")).toHaveLength(5)
    expect(await sheet().findByText("Noon: sandwiches, if Ada remembers.")).toBeDefined()

    await fill("Your name", "Mary Jackson")
    await press("Join as a guest")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
  })

  it("sees who's in the space while nobody is there", async () => {
    await visit(day.links.writer)

    expect(wordsIn(screen.getByRole("region", { name: "Who’s in it" }))).toMatch(/^Who’s in it/)
    expect(screen.queryByRole("complementary", { name: "A page in this space" })).toBeNull()
  })

  it("keeps their name to try again when it doesn't work", async () => {
    const { wentTo } = await visit(day.links.writer)
    await fill("Your name", "Mary Jackson")
    network.pullTheCable()
    await press("Join as a guest")
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That didn’t go through. Check your connection and try again."
    )
    expect(wentTo).toEqual([])

    network.putTheCableBack()
    await press("Join as a guest")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
  })

  it("is asked for an account where guests can't come in, and doesn't see the page", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    const readComments = async (visitor: Browser) =>
      clientOf(visitor).comments.listThreads({ ...pageSubject("open-day-order"), status: "open" })
    const { browser: before } = await visit(day.links.writer)
    expect((await readComments(before)).threads).toEqual([])
    await changeLinks({ metadata: { role: "writer", guests: false } })
    const { browser } = await visit(day.links.writer)
    expect(await refusalOf(readComments(browser))).toBe("UNAUTHENTICATED")

    const back = encodeURIComponent(`/join/${day.spaceId}`)
    expect(screen.getByRole("link", { name: "Sign in to join" }).getAttribute("href")).toBe(`/sign-in?redirect=${back}`)
    expect(screen.getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe(
      `/sign-up?redirect=${back}`
    )
    expect(screen.queryByRole("textbox", { name: "Your name" })).toBeNull()
    expect(screen.queryByRole("complementary", { name: "A page in this space" })).toBeNull()
  })
})

describe("a guest who left the space", () => {
  it("comes back under their name", async () => {
    await day.ada.ask(() => removePerson({ data: { userId: day.dorothy.id } }))
    const { commenter } = await linksOf(day.ada, day.spaceId)
    const { wentTo } = await visit(commenter, day.dorothy)
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Your name" }).value).toBe("Dorothy Vaughan")

    await press("Join as a guest")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await roleOf(day.dorothy)).toBe("commenter")
  })
})

describe("someone with an account", () => {
  it("comes in with one press", async () => {
    const { wentTo } = await visit(day.links.viewer, day.noor)

    await press("Join as Noor Khan")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await roleOf(day.noor)).toBe("viewer")
  })

  it("is told to check the connection when there is none, and can try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { wentTo } = await visit(day.links.viewer, day.noor)
    network.pullTheCable()
    await press("Join as Noor Khan")
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That didn’t go through. Check your connection and try again."
    )

    network.putTheCableBack()
    await press("Join as Noor Khan")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
  })

  it("is told when the link stopped working while they read", async () => {
    const { wentTo } = await visit(day.links.viewer, day.noor)
    await changeLinks({ enabled: false })

    await press("Join as Noor Khan")

    expect((await screen.findByRole("alert")).textContent).toBe("This link doesn’t work anymore. Ask for a new one.")
    expect(wentTo).toEqual([])
    expect(await roleOf(day.noor)).toBe("nowhere")
  })
})

describe("someone who's in the space already", () => {
  it("goes to it, with what they could do before", async () => {
    const { wentTo } = await visit(day.links.viewer, day.grace)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("You’re in Open day")
    expect(screen.getByText("Its pages are open to you.")).toBeDefined()

    await press("Go to the space")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await roleOf(day.grace)).toBe("writer")
  })

  it("may do more once they go in through a link that gives more", async () => {
    await visit(day.links.commenter, day.katherine)
    expect(screen.getByText("This link lets you comment too.")).toBeDefined()
    const { wentTo } = await visit(day.links.writer, day.katherine)
    expect(screen.getByText("This link lets you write too.")).toBeDefined()

    await press("Go to the space")

    await waitFor(() => expect(wentTo).toEqual(["/"]))
    expect(await roleOf(day.katherine)).toBe("writer")
  })

  it("is told when they were taken out meanwhile", async () => {
    const { wentTo } = await visit(day.links.viewer, day.grace)
    await day.ada.ask(() => removePerson({ data: { userId: day.grace.id } }))

    await press("Go to the space")

    expect((await screen.findByRole("alert")).textContent).toBe("You’re not in this space anymore.")
    expect(wentTo).toEqual([])
  })
})

describe("a link that doesn't work", () => {
  it.each([
    ["with a code nobody made", () => `${day.links.writer}x`],
    ["without the part that lets people in", () => new URL(`/join/${day.spaceId}`, day.links.writer).href]
  ])("says so %s", async (_, link) => {
    const address = link()
    await (address.includes("/s/") ? visit(address) : openPage(new URL(address).pathname))

    expect(screen.queryByRole("main")).toBeNull()
    expect(screen.getByText("This link doesn’t work")).toBeDefined()
    expect(screen.getByRole("link", { name: "Go to Better Pages" }).getAttribute("href")).toBe("/")
  })
})
