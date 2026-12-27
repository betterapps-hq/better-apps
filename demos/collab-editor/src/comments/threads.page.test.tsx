// Comments on a page's words: starting a thread, following the words, replying, resolving and reactions.
import { mentionToken } from "@better-apps/mentions"
import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { clientOf, commentOn, replyIn } from "../../test/client"
import { hour, now, second } from "../../test/clock"
import { goAfter, goToEnd, pageText, pressKey, select, type } from "../../test/editing"
import { openElsewhere } from "../../test/elsewhere"
import { addPage } from "../../test/openDay"
import { click, findItem, openPage, press, resizeTo, wait, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { user } from "../../test/user"
import { network } from "../../test/workers/sockets"
import { removePerson, setRole } from "../spaces/spaces.functions"
import { pageSubject } from "../subjects"

const day = setUpOpenDay()

const pageId = "open-day-order"

/** What the app's clients say without a connection. */
const unreachable = "The server couldn't be reached."

/** Opens a page of six short lines as someone. */
async function open(who = day.ada, search = "") {
  await openPage(`/pages/${pageId}${search}`, who)
  return pageText()
}

/** The words that are marked in the page, each time with "*" around those of the thread that's open. */
const marked = () =>
  [...document.querySelectorAll("[data-thread]")].map((mark) =>
    mark.classList.contains("active") ? `*${mark.textContent}*` : mark.textContent
  )

const panel = () => screen.findByRole("complementary", { name: "Comments" })

/** A thread's card, once it's open. */
const card = async (quote: string) => screen.findByRole("article", { name: `Thread about “${quote}”` })

/** What's said in a thread's card, a line for each comment, once it has loaded. */
async function said(quote: string) {
  const thread = await card(quote)
  await waitFor(() => expect(thread.querySelector(".messages > li")).not.toBeNull())
  return [...thread.querySelectorAll(".messages > li")].map((message) => wordsIn(message))
}

/** Writes in a comment's field. */
const write = async (label: string, words: string) => {
  const field = await screen.findByRole("textbox", { name: label })
  await goToEnd(field)
  await type(field, words)
  return field
}

const threads = async (who = day.ada, status: "open" | "resolved" = "open") =>
  (await clientOf(who).comments.listThreads({ ...pageSubject(pageId), status })).threads

describe("a comment on words", () => {
  it("starts with selecting them, and is open for everyone once it's posted", async () => {
    await addPage({ id: pageId })
    const grace = openElsewhere(day.grace, pageId)
    const text = await open()
    await select(text, "sandwiches")
    await press("Comment")

    const form = await screen.findByRole("region", { name: "New comment" })
    expect(form.querySelector("blockquote")?.textContent).toBe("sandwiches")
    expect(marked()).toEqual(["*sandwiches*"])
    await write("New comment", "Cheese or ham?")
    await click(within(form).getByRole("button", { name: "Comment" }))

    expect(await said("sandwiches")).toEqual(["Ada11:00 AMCheese or ham?"])
    expect(screen.queryByRole("region", { name: "New comment" })).toBeNull()
    expect(marked()).toEqual(["*sandwiches*"])
    expect(screen.getByRole("button", { name: "Comments, 1 open" })).toBeDefined()
    await waitFor(() => expect(grace.others("page")).toMatchObject([{ metadata: { said: 1 } }]))
    expect(await threads(day.katherine)).toMatchObject([{ status: "open", commentCount: 1 }])
  })

  it("isn't posted without words, and is dropped with Escape", async () => {
    await addPage({ id: pageId })
    const text = await open()
    await select(text, "sandwiches")
    await press("Comment")
    const form = await screen.findByRole("region", { name: "New comment" })
    expect(within(form).getByRole("button", { name: "Comment" }).getAttribute("aria-disabled")).toBe("true")

    const field = await write("New comment", "  ")
    await pressKey(field, "Control+Enter")
    expect(screen.getByRole("region", { name: "New comment" })).toBeDefined()
    await pressKey(field, "Escape")

    expect(screen.queryByRole("region", { name: "New comment" })).toBeNull()
    expect(marked()).toEqual([])
    expect(await threads()).toEqual([])
    expect(within(await panel()).getByText(/^No open comments/).textContent).toBe(
      "No open comments. Select words in the page and choose Comment to start one."
    )
  })

  it("keeps what was written when it isn't posted, and says why", async () => {
    await addPage({ id: pageId })
    const text = await open()
    await select(text, "sandwiches")
    await press("Comment")
    const field = await write("New comment", "Cheese or ham?")
    network.pullTheCable()

    await pressKey(field, "Control+Enter")

    expect((await screen.findByRole("alert")).textContent).toBe(unreachable)
    expect(field.textContent).toBe("Cheese or ham?")
    network.putTheCableBack()
    await pressKey(field, "Control+Enter")
    expect(await said("sandwiches")).toHaveLength(1)
  })

  it("opens from its words in the page, and closes with the panel", async () => {
    await addPage({ id: pageId })
    await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await commentOn(day.grace, pageId, "the machine", "It's an unfair race.")
    const text = await open()
    await waitFor(() => expect(marked()).toEqual(["the machine", "sandwiches"]))
    await goAfter(text, "Two")

    await click(text.querySelector("[data-thread]") as Element)

    expect(await said("the machine")).toHaveLength(1)
    expect(document.activeElement).toBe(await card("the machine"))
    expect(marked()).toEqual(["*the machine*", "sandwiches"])
    await press("Close comments")
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull()
    expect(marked()).toEqual(["the machine", "sandwiches"])
  })

  it("isn't opened by selecting words in it", async () => {
    await addPage({ id: pageId })
    await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    const text = await open()
    await waitFor(() => expect(marked()).toEqual(["sandwiches"]))

    await user.pointer({ target: text.querySelector("[data-thread]") as Element, keys: "[MouseLeft>]" })
    await select(text, "sand")
    await user.pointer("[/MouseLeft]")

    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull()
  })

  it("opens with a link to it, also when it's resolved, and brings its words into view", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await clientOf(day.grace).comments.resolveThread({ threadId: thread.id })
    const shown = vi.spyOn(Element.prototype, "scrollIntoView")
    resizeTo({ height: 200 })

    await open(day.ada, `?thread=${thread.id}`)

    expect(await said("sandwiches")).toHaveLength(1)
    expect(screen.getByRole("tab", { name: "Resolved 1" }).getAttribute("aria-selected")).toBe("true")
    await waitFor(() => expect(marked()).toEqual(["*sandwiches*"]))
    expect(shown.mock.contexts).toContain(document.querySelector("[data-thread]"))
  })

  it("isn't found with another page's link", async () => {
    await addPage({ id: "open-day-plan" })
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, "open-day-plan", "Doors at ten", "In the morning?")

    await open(day.ada, `?thread=${thread.id}`)

    expect(await within(await panel()).findByText(/^No open comments/)).toBeDefined()
    expect(screen.queryByText("In the morning?")).toBeNull()
  })
})

describe("the words of a comment", () => {
  it("stay marked while people write before, after and in them", async () => {
    await addPage({ id: pageId })
    await commentOn(day.grace, pageId, "the machine", "It's an unfair race.")
    const grace = openElsewhere(day.grace, pageId)
    const text = await open()
    await waitFor(() => expect(marked()).toEqual(["the machine"]))
    await waitFor(() => expect(grace.status()).toBe("saved"))

    await goAfter(text, "Katherine")
    await type(text, " Johnson")
    expect(marked()).toEqual(["the machine"])
    grace.goAfter("races the")
    grace.write(" big")
    await waitFor(() => expect(marked()).toEqual(["the big machine"]))
    await goAfter(text, "the big machine")
    await type(text, ", again")
    expect(marked()[0]).toMatch(/^the big machine/)

    grace.goAfter("Running order")
    grace.write(" of the day")
    await waitFor(() => expect(text.textContent).toContain("Running order of the day"))
    expect(marked()[0]).toMatch(/^the big machine/)
  })

  it("are still quoted when someone deletes them", async () => {
    await addPage({ id: pageId })
    await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    const grace = openElsewhere(day.grace, pageId)
    await open()
    await waitFor(() => expect(marked()).toEqual(["sandwiches"]))
    await waitFor(() => expect(grace.status()).toBe("saved"))

    grace.erase("sandwiches")
    await waitFor(() => expect(marked()).toEqual([]))
    await press("Comments, 1 open")
    await press("Open the thread about “sandwiches”")

    expect((await card("sandwiches")).querySelector("blockquote")?.textContent).toBe("sandwiches")
  })
})

describe("a thread", () => {
  /** A page with a thread of Grace's on "sandwiches", opened by someone. */
  async function openThread(who = day.ada) {
    await addPage({ id: pageId })
    const { thread, comment } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await open(who, `?thread=${thread.id}`)
    await card("sandwiches")
    return { thread, comment }
  }

  it("takes replies, which everyone reads right away", async () => {
    const { thread } = await openThread()
    const grace = openElsewhere(day.grace, pageId)
    const field = await write("Reply", "Both, please.")
    await press("Reply")
    expect(field.textContent).toBe("")
    await waitFor(async () =>
      expect(await said("sandwiches")).toEqual(["Grace11:00 AMCheese or ham?", "Ada11:00 AMBoth, please."])
    )
    await waitFor(() => expect(grace.others("page")).toHaveLength(1))

    await wait(second)
    await replyIn(day.grace, thread.id, "Then I need more bread.")
    await act(async () => grace.announce())

    await waitFor(async () => expect((await said("sandwiches"))[2]).toBe("Grace11:00 AMThen I need more bread."))
    await press("Close comments")
    await press("Comments, 1 open")
    expect(await screen.findByText("2 replies")).toBeDefined()
  })

  it("stays there when what's new doesn't load, and catches up with the next change", async () => {
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { thread } = await openThread()
    const grace = openElsewhere(day.grace, pageId)
    await waitFor(() => expect(grace.others("page")).toHaveLength(1))
    await wait(second)
    await replyIn(day.grace, thread.id, "Then I need more bread.")
    const failing = vi.spyOn(day.ada, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))
    await act(async () => grace.announce())
    await waitFor(() => expect(reported).toHaveBeenCalled())
    expect(await said("sandwiches")).toEqual(["Grace11:00 AMCheese or ham?"])

    failing.mockRestore()
    await act(async () => grace.announce())

    await waitFor(async () =>
      expect(await said("sandwiches")).toEqual(["Grace11:00 AMCheese or ham?", "Grace11:00 AMThen I need more bread."])
    )
  })

  it("puts a reply back when it isn't posted, above what was written since", async () => {
    await openThread()
    const { promise: lost, reject: lose } = Promise.withResolvers<Response>()
    const field = await write("Reply", "Both, please.")
    vi.spyOn(day.ada, "fetch").mockReturnValue(lost)
    await pressKey(field, "Meta+Enter")
    expect(field.textContent).toBe("")
    await type(field, "Or neither.")
    lose(new TypeError("Failed to fetch"))

    expect((await screen.findByRole("alert")).textContent).toBe(unreachable)

    expect([...field.querySelectorAll("p")].map((line) => line.textContent)).toEqual(["Both, please.", "Or neither."])
  })

  it("is resolved for everyone, stays readable, and opens again", async () => {
    await openThread()
    const grace = openElsewhere(day.grace, pageId)

    await press("Resolve")

    await waitFor(() => expect(marked()).toEqual([]))
    expect(await screen.findByRole("tab", { name: "Open 0" })).toBeDefined()
    expect(within(await panel()).getByText(/^No open comments/)).toBeDefined()
    await waitFor(() => expect(grace.others("page")).toMatchObject([{ metadata: { said: 1 } }]))
    await click(await screen.findByRole("tab", { name: "Resolved 1" }))
    await screen.findByRole("button", { name: "Open the thread about “sandwiches”" })
    expect(marked()).toEqual([])
    await press("Open the thread about “sandwiches”")
    expect(marked()).toEqual(["*sandwiches*"])
    expect((await screen.findByRole("textbox", { name: "Reply" })).querySelector("p")?.dataset.placeholder).toBe(
      "Reply to reopen the thread"
    )

    await press("Reopen")

    expect(await screen.findByRole("tab", { name: "Open 1" })).toBeDefined()
    expect(await threads()).toMatchObject([{ status: "open" }])
  })

  it("comes back when it couldn't be resolved, and says so", async () => {
    await openThread()
    network.pullTheCable()

    await press("Resolve")

    expect(await screen.findByText("The thread wasn’t resolved")).toBeDefined()
    expect(screen.getByText(unreachable)).toBeDefined()
    await waitFor(() => expect(marked()).toEqual(["sandwiches"]))
  })

  it("couldn't be reopened either without a connection", async () => {
    const { thread } = await openThread()
    await clientOf(day.grace).comments.resolveThread({ threadId: thread.id })
    await open(day.ada, `?thread=${thread.id}`)
    await card("sandwiches")
    network.pullTheCable()

    await press("Reopen")

    expect(await screen.findByText("The thread wasn’t reopened")).toBeDefined()
  })

  it("loads the rest of a long one when asked", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    for (let count = 1; count <= 60; count += 1) {
      await replyIn(day.grace, thread.id, `Slice ${count}`)
    }
    await open(day.ada, `?thread=${thread.id}`)
    const before = (await said("sandwiches")).length
    expect(before).toBeLessThan(61)

    await press("Show more replies")

    await waitFor(async () => expect((await said("sandwiches")).length).toBeGreaterThan(before))
  })

  it("mentions people by name, and says who's a guest", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(
      day.dorothy,
      pageId,
      "sandwiches",
      `${mentionToken(day.ada.id)}, not @[everyone] eats ham.`
    )

    await open(day.grace, `?thread=${thread.id}`)

    expect(await said("sandwiches")).toEqual(["DorothyGuest11:00 AM@Ada, not @[everyone] eats ham."])
  })

  it("keeps the name of someone who has left the space", async () => {
    const { thread } = await openThread(day.alan)
    await replyIn(day.alan, thread.id, "Ham.")
    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    await open(day.ada, `?thread=${thread.id}`)

    expect((await said("sandwiches"))[1]).toBe("Alan11:00 AMHam.")
  })

  it("says when each thing was said", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    vi.setSystemTime(now.getTime() + 24 * hour)
    await replyIn(day.alan, thread.id, "Ham.")

    await open(day.ada, `?thread=${thread.id}`)

    expect(await said("sandwiches")).toEqual(["GraceYesterdayCheese or ham?", "Alan11:00 AMHam."])
    expect((await card("sandwiches")).querySelector("time")?.dateTime).toMatch(/^2026-05-12T10:00:/)
  })
})

describe("someone's own comment", () => {
  /** Ada's comment on "sandwiches", with its menu open. */
  async function openOwn(who = day.ada) {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.ada, pageId, "sandwiches", `Ask ${mentionToken(day.grace.id)} about ham.`)
    await open(who, `?thread=${thread.id}`)
    const own = await card("sandwiches")
    return { thread, own }
  }

  it("can be changed, and says it was", async () => {
    const { own } = await openOwn()
    await click(await within(own).findByRole("button", { name: "More" }))
    await click(await findItem("Edit"))
    const field = await write("Edit comment", " And cheese.")
    // The menu is gone while it's being changed.
    expect(within(own).queryByRole("button", { name: "More" })).toBeNull()
    expect(field.textContent).toBe("Ask @Grace about ham. And cheese.")
    expect(within(own).queryByRole("button", { name: "Add files" })).not.toBeNull()

    await press("Save")

    await waitFor(async () =>
      expect(await said("sandwiches")).toEqual(["Ada11:00 AM, editedAsk @Grace about ham. And cheese."])
    )
    expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull()
  })

  it("stays as it was after Cancel", async () => {
    const { own } = await openOwn()
    await click(await within(own).findByRole("button", { name: "More" }))
    await click(await findItem("Edit"))
    await write("Edit comment", " And cheese.")

    await press("Cancel")

    expect(await said("sandwiches")).toEqual(["Ada11:00 AMAsk @Grace about ham."])
  })

  it("can be deleted, after asking, and leaves its place in the thread", async () => {
    const { own, thread } = await openOwn()
    await replyIn(day.grace, thread.id, "Ham it is.")
    await click(await within(own).findByRole("button", { name: "More" }))
    await click(await findItem("Delete"))
    const question = await screen.findByRole("alertdialog", { name: "Delete this comment?" })
    expect(within(question).getByText("Its files and reactions go with it. You can’t undo this.")).toBeDefined()

    await press("Delete comment")

    await waitFor(async () => expect((await said("sandwiches"))[0]).toBe("This comment was deleted."))
  })

  it("isn't deleted without a connection, which an alert says", async () => {
    const { own } = await openOwn()
    await click(await within(own).findByRole("button", { name: "More" }))
    await click(await findItem("Delete"))
    await screen.findByRole("alertdialog")
    network.pullTheCable()

    await press("Delete comment")

    expect(await screen.findByText("The comment wasn’t deleted")).toBeDefined()
    await waitFor(async () => expect(await said("sandwiches")).toEqual(["Ada11:00 AMAsk @Grace about ham."]))
  })

  it("has no menu for someone else who only comments", async () => {
    const { own } = await openOwn(day.alan)

    expect(await within(own).findByRole("button", { name: "Add a reaction" })).toBeDefined()
    expect(within(own).queryByRole("button", { name: "More" })).toBeNull()
  })
})

describe("whoever started the space", () => {
  it("can delete someone else's comment, and not change it", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await open(day.ada, `?thread=${thread.id}`)
    await click(await within(await card("sandwiches")).findByRole("button", { name: "More" }))

    expect(await findItem("Delete")).toBeDefined()
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull()
  })
})

describe("someone who can only look", () => {
  it("reads the comments, with nothing to add to them", async () => {
    await addPage({ id: pageId })
    const { thread, comment } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await clientOf(day.alan).reactions.react({
      subjectType: "comments.comment",
      subjectId: comment.id,
      emoji: "👍"
    })
    await open(day.katherine, `?thread=${thread.id}`)

    expect(await said("sandwiches")).toEqual(["Grace11:00 AMCheese or ham?"])
    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Add a reaction" })).toBeNull()
    const thumbs = await screen.findByRole("button", { name: "Thumbs up, 1 person" })
    await click(thumbs)
    expect(thumbs.getAttribute("aria-disabled")).toBe("true")
    expect(thumbs.getAttribute("aria-pressed")).toBe("false")
  })

  it("can answer as soon as they're allowed to", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    const grace = openElsewhere(day.grace, pageId)
    await open(day.katherine, `?thread=${thread.id}`)
    await card("sandwiches")
    await waitFor(() => expect(grace.others("space")).toHaveLength(1))

    await day.ada.ask(() => setRole({ data: { userId: day.katherine.id, role: "commenter" } }))
    await act(async () => grace.space.update({ revision: 1 }))

    expect(await screen.findByRole("textbox", { name: "Reply" })).toBeDefined()
  })
})

describe("a reaction", () => {
  const openWithComment = async () => {
    await addPage({ id: pageId })
    const { thread, comment } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    const on = { subjectType: "comments.comment", subjectId: comment.id } as const
    await clientOf(day.alan).reactions.react({ ...on, emoji: "🎉" })
    await open(day.ada, `?thread=${thread.id}`)
    await card("sandwiches")
    return on
  }

  it("is one for each person, and taken back with another press", async () => {
    await openWithComment()
    await press("Add a reaction")
    const picker = await screen.findByRole("dialog", { name: "Reactions" })
    expect(
      within(picker)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Thumbs up", "Heart", "Celebrate", "Big smile", "Looking"])
    await click(within(picker).getByRole("button", { name: "Heart" }))

    const own = await screen.findByRole("button", { name: "Heart, 1 person" })
    expect(own.getAttribute("aria-pressed")).toBe("true")
    await waitFor(() => expect(document.activeElement).toBe(own))
    expect(screen.queryByRole("button", { name: "Add a reaction" })).toBeNull()
    const other = screen.getByRole("button", { name: "Celebrate, 1 person" })
    expect(other.getAttribute("aria-disabled")).toBe("true")
    await click(other)
    expect(other.getAttribute("aria-pressed")).toBe("false")

    await click(own)
    expect(await screen.findByRole("button", { name: "Add a reaction" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Heart, 1 person" })).toBeNull()
  })

  it("is added to the same one of someone else", async () => {
    const on = await openWithComment()

    await click(await screen.findByRole("button", { name: "Celebrate, 1 person" }))

    expect(await screen.findByRole("button", { name: "Celebrate, 2 people" })).toBeDefined()
    await waitFor(async () =>
      expect((await clientOf(day.grace).reactions.listReactors({ ...on, emoji: "🎉" })).userIds).toHaveLength(2)
    )
  })

  it("says who it's from", async () => {
    await openWithComment()
    const party = await screen.findByRole("button", { name: "Celebrate, 1 person" })

    await user.hover(party)
    await wait(second)

    expect(await screen.findByText("Alan")).toBeDefined()
  })

  it("says so when it can't tell who it's from", async () => {
    await openWithComment()
    const party = await screen.findByRole("button", { name: "Celebrate, 1 person" })
    network.pullTheCable()

    await user.hover(party)
    await wait(second)

    expect(await screen.findByText("Couldn’t load who it’s from")).toBeDefined()
  })

  it("says when it didn't go through", async () => {
    await openWithComment()
    network.pullTheCable()

    await click(await screen.findByRole("button", { name: "Celebrate, 1 person" }))

    expect(await within(screen.getByRole("group", { name: "Reactions" })).findByRole("alert")).toBeDefined()
    expect(screen.getByRole("button", { name: "Celebrate, 1 person" })).toBeDefined()
  })
})

describe("the comments of a page", () => {
  /** Has some of what the page asks for fail. */
  function failFor(part: string) {
    const { fetch } = day.ada
    return vi.spyOn(day.ada, "fetch").mockImplementation(async (address, init) => {
      if (String(address instanceof Request ? address.url : address).includes(part)) {
        throw new TypeError("Failed to fetch")
      }
      return fetch(address, init)
    })
  }

  it("say so when they don't load", async () => {
    await addPage({ id: pageId })
    failFor("/api/apps/comments")
    await open()

    await click(await screen.findByRole("button", { name: /^Comments/ }))

    expect(
      await screen.findByText("The comments didn’t load. Check your connection and open them again.")
    ).toBeDefined()
  })

  it("say so when only the files don't load", async () => {
    await addPage({ id: pageId })
    const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    failFor("/api/apps/attachments")

    await open(day.ada, `?thread=${thread.id}`)

    expect(await screen.findByText("The files didn’t load.")).toBeDefined()
    expect(screen.getByText("Cheese or ham?")).toBeDefined()
  })

  it("show the newest first, and older ones when asked", async () => {
    await addPage({ id: pageId })
    for (let count = 1; count <= 25; count += 1) {
      await commentOn(day.grace, pageId, "sandwiches", `Slice ${count}`)
    }
    await open()
    await press("Comments, 25 open")
    const texts = () => [...document.querySelectorAll(".threads .comment-text")].map((text) => text.textContent)
    await waitFor(() => expect(texts().at(0)).toBe("Slice 25"))
    expect(texts()).not.toContain("Slice 1")

    await press("Show more")

    await waitFor(() => expect(texts()).toHaveLength(25))
    expect(texts().at(-1)).toBe("Slice 1")
  })

  it("list a thread whose first comment was deleted, for its replies", async () => {
    await addPage({ id: pageId })
    const { thread, comment } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await replyIn(day.grace, thread.id, "Both.")
    await clientOf(day.grace).comments.deleteComment({ commentId: comment.id })
    await open()

    await press("Comments, 1 open")

    const row = (await screen.findByText("1 reply")).closest("article") as HTMLElement
    expect(within(row).getByText("This comment was deleted.")).toBeDefined()
  })

  it("are in a sheet over the page on a phone", async () => {
    resizeTo({ width: 390 })
    await addPage({ id: pageId })
    await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
    await open()

    await press("Comments, 1 open")
    const sheet = await screen.findByRole("dialog", { name: "Comments" })
    expect(await within(sheet).findByText("Cheese or ham?")).toBeDefined()
    await press("Close comments")
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comments" })).toBeNull())

    await press("Comments, 1 open")
    await pressKey(await screen.findByRole("dialog", { name: "Comments" }), "Escape")
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comments" })).toBeNull())
  })
})
