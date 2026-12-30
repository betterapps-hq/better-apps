// The conversation on an invoice's timeline: writing, answering, changing and resolving comments, as the team and as
// visitors with a link.
import { act, screen, waitFor, within } from "@testing-library/react"
import type { Editor } from "@tiptap/core"
import { eq } from "drizzle-orm"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose } from "../test/network"
import { click, dialog, editorIn, hover, keys, openPage, pick, press, textOf, type, write } from "../test/page"
import { visitorOf } from "../test/steps"
import { call, currentVisitor, type Person } from "../test/visitor"
import { db, ids } from "../test/workspace"
import { user } from "./db/auth-schema"

const composer = "Comment on the invoice"

/** Where a comment box is, with its buttons. */
const boxOf = async (label: string) =>
  within((await screen.findByRole("textbox", { name: label })).closest<HTMLElement>("form")!)

/** The thread that says something. */
const thread = async (text: string) => within((await screen.findByText(text)).closest<HTMLElement>("article")!)

/** The timeline's stop that a thread is on, with who started it. */
const stop = async (text: string | RegExp) => (await screen.findByText(text)).closest("li.stop")!

/** What the server keeps on an invoice, as someone reads it. */
async function saved(id: string, who: Parameters<typeof call>[0] = "ada") {
  const { body } = await call(who, `GET /comments/threads?subjectType=invoice&subjectId=${id}`)
  return Promise.all(
    body.threads.map(async ({ id: threadId, visibility }: { id: string; visibility: string }) => {
      const { body: page } = await call(who, `GET /comments/threads/${threadId}/comments`)
      return { visibility, says: page.comments.map(({ text }: { text: string }) => text) }
    })
  )
}

const paragraphs = async (id: string) => {
  const { body } = await call("ada", `GET /comments/threads?subjectType=invoice&subjectId=${id}`)
  const { body: page } = await call("ada", `GET /comments/threads/${body.threads[0].id}/comments`)
  return page.comments[0].body.content
}

const boxText = (label: string) =>
  (screen.getByRole("textbox", { name: label }) as HTMLElement & { editor: Editor }).editor.getText()

describe("commenting", () => {
  it("puts a comment at the end of the timeline, for everyone who can see the invoice", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Rate agreed by phone")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    expect(textOf(await stop("Rate agreed by phone"))).toMatch(/^AT ?You commentedNov 6/)
    expect(boxText(composer)).toBe("")
    await waitFor(async () =>
      expect(await saved("inv-1013")).toEqual([{ visibility: "default", says: ["Rate agreed by phone"] }])
    )

    await openPage("/invoices/inv-1013", await visitorOf("inv-1013", "view"))
    expect(textOf(await stop("Rate agreed by phone"))).toContain("Alan Turing commented")
  })

  it("keeps a comment for the team when that's who it's for", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await pick("Who can read it: Everyone", /^Team only/, "menuitemradio")
    await write(composer, "They always pay late")
    await keys("{Control>}{Enter}{/Control}")

    expect((await stop("They always pay late")).textContent).toContain("Team only")
    await waitFor(async () =>
      expect(await saved("inv-1013")).toEqual([{ visibility: "team", says: ["They always pay late"] }])
    )
    // The next one is for the team too, until someone changes it.
    expect(screen.getByRole("button", { name: "Who can read it: Team only" })).toBeDefined()
    await openPage("/invoices/inv-1013", await visitorOf("inv-1013", "comment"))
    expect(screen.queryByText("They always pay late")).toBeNull()
  })

  it("doesn't post an empty comment", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const box = await write(composer, "   ")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    await waitFor(() => expect(document.activeElement).toBe(box))
    expect(await saved("inv-1013")).toEqual([])
  })

  it("shows a comment at once, and gives its text back when it can't be posted", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const connection = lose("POST", /\/comments\/threads$/)
    await write(composer, "Rate agreed by phone")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    expect(await (await boxOf(composer)).findByRole("alert")).toBeDefined()
    expect(boxText(composer)).toBe("Rate agreed by phone")
    connection.mend()
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))
    await waitFor(async () => expect(await saved("inv-1013")).toHaveLength(1))
    await waitFor(async () => expect((await boxOf(composer)).queryByRole("alert")).toBeNull())
  })

  it("keeps what's typed while a comment that fails is on its way, after its text", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const post = hold("POST", /\/comments\/threads$/)
    await write(composer, "First")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))
    await waitFor(() => expect(post.count).toBe(1))
    await write(composer, "Second")
    post.fail()

    await waitFor(() => expect(boxText(composer)).toBe("First\n\nSecond"))
  })

  it("asks someone whose session ended to sign in, and keeps what they wrote", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Rate agreed by phone")
    await currentVisitor().send("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    })
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    const link = await screen.findByRole("button", { name: "Open a new tab to sign in" })
    expect(link.getAttribute("href")).toBe("/sign-in?redirect=%2Finvoices%2Finv-1013")
    expect(boxText(composer)).toBe("Rate agreed by phone")
  })
})

describe("formatting", () => {
  it("posts what's written as it looks", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Rate ")
    await press("Bold")
    await write(composer, "agreed")
    await press("Bold")
    await press("Italic")
    await write(composer, " by")
    await press("Italic")
    await press("Strikethrough")
    await write(composer, " phone")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    const comment = await thread("agreed")
    expect(comment.getByText("agreed").tagName).toBe("STRONG")
    expect(comment.getByText("by").tagName).toBe("EM")
    expect(comment.getByText("phone").tagName).toBe("S")
  })

  it.each([
    ["Bulleted list", "bulletList", "UL"],
    ["Numbered list", "orderedList", "OL"]
  ])("makes a %s", async (button, kind, tag) => {
    await openPage("/invoices/inv-1013", "alan")
    await press(button)
    expect(screen.getByRole("button", { name: button }).getAttribute("aria-pressed")).toBe("true")
    await write(composer, "Check the VAT")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    expect((await screen.findByText("Check the VAT")).closest("ul, ol")?.tagName).toBe(tag)
    await waitFor(async () => expect((await paragraphs("inv-1013"))[0].type).toBe(kind))
  })

  it("keeps a line break inside a paragraph", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Bill to:")
    await keys("{Shift>}{Enter}{/Shift}")
    await write(composer, "Harbor Light")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    const words = await screen.findByText(/^Bill to:/, { selector: ".comment-body p" })
    expect([...words.childNodes].map((node) => node.textContent || node.nodeName)).toEqual([
      "Bill to:",
      "BR",
      "Harbor Light"
    ])
  })

  it("makes a quote", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await press("Quote")
    await write(composer, "Net 30, as agreed")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    await waitFor(async () =>
      expect((await thread("Net 30, as agreed")).getByText("Net 30, as agreed").closest("blockquote")).not.toBeNull()
    )
  })

  it("shows the lists and bold words of the conversations it starts with", async () => {
    await openPage("/invoices/inv-1014", "grace")

    expect(screen.getByText("competition rate").tagName).toBe("STRONG")
    expect(within((await screen.findByText("competition rate")).closest("ul")!).getAllByRole("listitem")).toHaveLength(
      2
    )
  })
})

describe("links in a comment", () => {
  const addLink = async (address: string) => {
    await press("Link")
    await type("Link address", address)
    await keys("{Enter}")
  }

  it.each([
    ["quotes.example/12", "https://quotes.example/12"],
    ["http://quotes.example", "http://quotes.example"],
    ["ada@example.com", "mailto:ada@example.com"]
  ])("adds %s as a link to %s", async (typed, href) => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "See ")
    await addLink(typed)
    await waitFor(() => expect(screen.queryByLabelText("Link address")).toBeNull())
    await write(composer, " and reply")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    await waitFor(async () => {
      const link = (await stop(/and reply/)).querySelector("a")
      expect([link?.textContent, link?.getAttribute("href")]).toEqual([typed, href])
    })
  })

  it("links the selected words, and takes the link off again", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const box = await write(composer, "the quote")
    const editor = await editorIn(composer)
    const select = () => act(() => void editor.commands.selectAll())
    select()
    await addLink("quotes.example/12")
    await waitFor(() => expect(box.querySelector("a")?.getAttribute("href")).toBe("https://quotes.example/12"))

    select()
    await press("Link")
    expect((await screen.findByLabelText<HTMLInputElement>("Link address")).value).toBe("https://quotes.example/12")
    await type("Link address", "")
    await press("Save")
    await waitFor(() => expect(box.querySelector("a")).toBeNull())
    expect(boxText(composer)).toBe("the quote")
  })

  it("refuses what isn't an address", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await addLink("the quote")

    expect(await screen.findByText("Enter a web or email address, such as example.com.")).toBeDefined()
    await type("Link address", "quotes.example")
    expect(screen.queryByText("Enter a web or email address, such as example.com.")).toBeNull()
  })
})

describe("emoji", () => {
  it("adds one where the caret is, picked with the keyboard", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Paid ")
    await press("Add an emoji")
    const first = await screen.findByRole("button", { name: "Thumbs up" })
    act(() => first.focus())
    await keys("{ArrowDown}{ArrowDown}{ArrowRight}{ArrowLeft}a")
    // Two rows of eight down.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Celebrate")
    await keys("{ArrowUp}")
    await click(document.activeElement!)

    await waitFor(() => expect(boxText(composer)).toBe("Paid 🙂"))
  })
})

describe("mentions", () => {
  const suggestions = async () =>
    within(await screen.findByRole("list", { name: "People to mention" }))
      .getAllByRole("listitem")
      .map((item) => item.querySelector("button > span:last-child")?.textContent)

  it("suggests people by name, and mentions the one that Enter picks", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Ask @gra")
    await waitFor(async () => expect(await suggestions()).toEqual(["Grace Hopper"]))
    expect(screen.getByText("Grace Hopper, 1 of 1. Enter picks, arrow keys move.")).toBeDefined()
    await keys("{Enter}")
    await write(composer, "first")
    expect(boxText(composer)).toBe("Ask @Grace Hopper first")
    await keys("{Meta>}{Enter}{/Meta}")

    await waitFor(async () =>
      expect(await paragraphs("inv-1013")).toEqual([
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ask " },
            { type: "mention", attrs: { id: ids.grace } },
            { type: "text", text: " first" }
          ]
        }
      ])
    )
    expect(screen.getByText("@Grace Hopper").className).toBe("mention")
  })

  it("moves through the suggestions with the arrow keys, round the ends", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "@")
    await waitFor(async () => expect((await suggestions()).length).toBeGreaterThan(1))
    const people = await suggestions()
    const current = () =>
      screen.getByRole("list", { name: "People to mention" }).querySelector('[aria-current="true"]')?.textContent

    expect(current()).toContain(people[0])
    await keys("{ArrowDown}")
    expect(current()).toContain(people[1])
    await keys("{ArrowUp}")
    await keys("{ArrowUp}")
    expect(current()).toContain(people.at(-1))
    await keys("{Tab}")
    expect(boxText(composer)).toBe(`@${people.at(-1)} `)
  })

  it("follows the mouse, so Enter picks the one it's on", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "@")
    await waitFor(async () => expect((await suggestions()).length).toBeGreaterThan(1))
    const last = (await suggestions()).at(-1)
    await hover(await screen.findByRole("button", { name: new RegExp(`${last}$`) }))
    await keys("{Enter}")

    expect(boxText(composer)).toBe(`@${last} `)
  })

  it("takes the one that's clicked", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await press("Mention someone")
    await click(await screen.findByRole("button", { name: /Ada Lovelace$/ }))

    expect(boxText(composer)).toBe("@Ada Lovelace ")
  })

  it("closes the suggestions on Escape, and keeps what was typed", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Ask")
    // The button leaves a space before the @, so it isn't part of the word.
    await press("Mention someone")
    await suggestions()
    await keys("{Escape}")

    await waitFor(() => expect(screen.queryByRole("list", { name: "People to mention" })).toBeNull())
    expect(boxText(composer)).toBe("Ask @")
  })

  it("sends the comment on Ctrl+Enter while suggestions show, instead of picking one", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Ask @")
    await suggestions()
    await keys("{Control>}{Enter}{/Control}")

    await waitFor(async () =>
      expect(await paragraphs("inv-1013")).toEqual([{ type: "paragraph", content: [{ type: "text", text: "Ask @" }] }])
    )
  })

  it("shows the current name of someone whose name changed", async () => {
    await openPage("/invoices/inv-1009", "grace")
    expect(await screen.findByText("@Ada Lovelace")).toBeDefined()

    await db.update(user).set({ name: "Ada King" }).where(eq(user.id, ids.ada))
    await openPage("/invoices/inv-1009", "grace")
    expect(await screen.findByText("@Ada King")).toBeDefined()
  })
})

it("shows the newest comments first when there are many, and the rest when asked", async () => {
  for (let count = 1; count <= 30; count += 1) {
    vi.setSystemTime(Date.now() + 1000)
    await call("alan", "POST /comments/threads", {
      subjectType: "invoice",
      subjectId: "inv-1013",
      comment: { text: `Note ${count}` }
    })
  }
  await openPage("/invoices/inv-1013", "alan")
  expect(await screen.findByText("Note 30")).toBeDefined()
  expect(screen.queryByText("Note 1")).toBeNull()
  await press("Show more comments")

  expect(await screen.findByText("Note 1")).toBeDefined()
})

it("shows a thread's first replies, and the rest when asked", async () => {
  const { body } = await call("alan", "POST /comments/threads", {
    subjectType: "invoice",
    subjectId: "inv-1013",
    comment: { text: "Reply 1" }
  })
  for (let count = 2; count <= 25; count += 1) {
    vi.setSystemTime(Date.now() + 1000)
    await call("alan", `POST /comments/threads/${body.thread.id}/comments`, { text: `Reply ${count}` })
  }
  await openPage("/invoices/inv-1013", "alan")
  const replies = await thread("Reply 1")
  expect(replies.getByText("Reply 20")).toBeDefined()
  expect(replies.queryByText("Reply 21")).toBeNull()
  await click(replies.getByRole("button", { name: "Show more replies" }))

  expect(await replies.findByText("Reply 25")).toBeDefined()
  expect(replies.queryByRole("button", { name: "Show more replies" })).toBeNull()
})

describe("answering", () => {
  it("adds a reply under the comment, and closes its box", async () => {
    await openPage("/invoices/inv-1012", "ada")
    await click((await thread("Sent along with the design system handoff.")).getByRole("button", { name: "Reply" }))
    await write("Reply to Grace Hopper", "Thank you")
    await click((await boxOf("Reply to Grace Hopper")).getByRole("button", { name: "Reply" }))

    expect((await thread("Sent along with the design system handoff.")).getByText("Thank you")).toBeDefined()
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Reply to Grace Hopper" })).toBeNull())
    expect(await saved("inv-1012")).toEqual([
      { visibility: "default", says: ["Sent along with the design system handoff.", "Thank you"] }
    ])
  })

  it("keeps the box open when the next reply was started before the first was posted", async () => {
    await openPage("/invoices/inv-1012", "ada")
    await click((await thread("Sent along with the design system handoff.")).getByRole("button", { name: "Reply" }))
    const post = hold("POST", /\/comments$/)
    await write("Reply to Grace Hopper", "Thank you")
    await click((await boxOf("Reply to Grace Hopper")).getByRole("button", { name: "Reply" }))
    await waitFor(() => expect(post.count).toBe(1))
    await write("Reply to Grace Hopper", "Did they pay?")
    post.letGo()

    await waitFor(async () => expect((await saved("inv-1012"))[0]!.says).toHaveLength(2))
    await waitFor(async () =>
      expect(
        (await boxOf("Reply to Grace Hopper")).getByRole("button", { name: "Reply" }).getAttribute("aria-disabled")
      ).not.toBe("true")
    )
    expect(boxText("Reply to Grace Hopper")).toBe("Did they pay?")
  })

  it("closes an empty reply on Escape, with the focus back on Reply", async () => {
    await openPage("/invoices/inv-1012", "ada")
    const { getByRole } = await thread("Sent along with the design system handoff.")
    await click(getByRole("button", { name: "Reply" }))
    const box = await screen.findByRole("textbox", { name: "Reply to Grace Hopper" })
    await waitFor(() => expect(document.activeElement).toBe(box))
    await keys("{Escape}")

    await waitFor(() => expect(getByRole("button", { name: "Reply" })).toBeDefined())
    await waitFor(() => expect(document.activeElement).toBe(getByRole("button", { name: "Reply" })))
  })

  it("resolves a thread into a line, and opens and reopens it", async () => {
    await openPage("/invoices/inv-1012", "ada")
    await click((await thread("Sent along with the design system handoff.")).getByRole("button", { name: "Resolve" }))
    expect(await screen.findByText("Thread resolved")).toBeDefined()
    const line = await screen.findByRole("button", { name: "Resolved, 1 comment" })
    expect(line.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Sent along with the design system handoff.")).toBeNull()

    await click(line)
    expect(line.getAttribute("aria-expanded")).toBe("true")
    await click((await thread("Sent along with the design system handoff.")).getByRole("button", { name: "Reopen" }))
    expect(await screen.findByText("Thread reopened")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Resolved, 1 comment" })).toBeNull()
  })

  it("says when a thread couldn't be resolved, and leaves it open", async () => {
    await openPage("/invoices/inv-1012", "ada")
    lose("PUT", /\/resolution$/)
    await click((await thread("Sent along with the design system handoff.")).getByRole("button", { name: "Resolve" }))

    expect(await screen.findByText("The thread couldn’t be resolved")).toBeDefined()
    expect(await screen.findByText("Sent along with the design system handoff.")).toBeDefined()
  })
})

describe("changing a comment", () => {
  const menu = (whose: string, when: string) => `More for ${whose} comment from ${when}`
  const menuItems = async (name: string) => {
    await press(name)
    return (await screen.findAllByRole("menuitem")).map((item) => item.textContent)
  }

  it("lets its author edit it, and says that it was", async () => {
    await openPage("/invoices/inv-1012", "grace")
    await pick(menu("your", "Nov 2, 2026, 5:20 PM UTC"), "Edit")
    const editor = await editorIn("Edit your comment")
    expect(editor.getText()).toBe("Sent along with the design system handoff.")
    act(() => void editor.commands.selectAll())
    await write("Edit your comment", "Sent with the handoff.")
    await click((await boxOf("Edit your comment")).getByRole("button", { name: "Save" }))

    expect((await thread("Sent with the handoff.")).getByText("Edited")).toBeDefined()
    await waitFor(async () => expect((await saved("inv-1012"))[0]).toMatchObject({ says: ["Sent with the handoff."] }))
  })

  it("keeps the mentions in a comment that's edited", async () => {
    await openPage("/invoices/inv-1009", "alan")
    await pick(menu("your", "Oct 21, 2026, 10:24 AM UTC"), "Edit")
    const editor = await editorIn("Edit your comment")

    expect(editor.getText()).toBe("@Ada Lovelace two were cut in the last round, so six is right.")
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom))
    await keys("{Escape}")
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit your comment" })).toBeNull())
    expect(await screen.findByText(/two were cut in the last round/)).toBeDefined()
  })

  it("brings the edit back when it can't be saved", async () => {
    await openPage("/invoices/inv-1012", "grace")
    lose("PATCH", /\/comments\/comments\//)
    await pick(menu("your", "Nov 2, 2026, 5:20 PM UTC"), "Edit")
    await write("Edit your comment", " Thanks")
    await keys("{Control>}{Enter}{/Control}")

    expect(await screen.findByText("The comment couldn’t be saved")).toBeDefined()
    expect(boxText("Edit your comment")).toBe("Sent along with the design system handoff. Thanks")
  })

  it("has nothing in it for someone else's comment", async () => {
    await openPage("/invoices/inv-1012", "alan")

    await screen.findByText("Sent along with the design system handoff.")
    expect(screen.queryByRole("button", { name: /^More for/ })).toBeNull()
  })

  it("lets Ada delete someone else's comment, but not change it", async () => {
    await openPage("/invoices/inv-1012", "ada")
    expect(await menuItems(menu("Grace Hopper’s", "Nov 2, 2026, 5:20 PM UTC"))).toEqual(["Remove reactions", "Delete"])
    await click(screen.getByRole("menuitem", { name: "Delete" }))
    const confirmation = await dialog("Delete this comment and its thread?")
    await click(confirmation.getByRole("button", { name: "Delete" }))

    expect(await screen.findByText("Comment and its thread deleted")).toBeDefined()
    expect(screen.queryByText("Sent along with the design system handoff.")).toBeNull()
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Timeline"))
    expect(await saved("inv-1012")).toEqual([])
  })

  it("leaves a deleted comment's place in a longer thread", async () => {
    await openPage("/invoices/inv-1009", "alan")
    await pick(menu("your", "Oct 21, 2026, 10:24 AM UTC"), "Delete")
    await click((await dialog("Delete this comment?")).getByRole("button", { name: "Delete" }))

    expect(await screen.findByText("Comment deleted")).toBeDefined()
    expect((await thread("Six posters? The brief said eight.")).getByText("This comment was deleted.")).toBeDefined()
  })

  it("lets only Ada delete a whole thread, and does nothing until she confirms", async () => {
    await openPage("/invoices/inv-1009", "ada")
    const first = menu("your", "Oct 21, 2026, 10:00 AM UTC")
    await pick(first, "Delete thread")
    const cancelled = await dialog("Delete this thread?")
    expect(cancelled.getByText("2 comments will be deleted for everyone. This can’t be undone.")).toBeDefined()
    await click(cancelled.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await saved("inv-1009")).toHaveLength(1)

    await pick(first, "Delete thread")
    await click((await dialog("Delete this thread?")).getByRole("button", { name: "Delete thread" }))
    expect(await screen.findByText("Thread deleted")).toBeDefined()
    expect(await saved("inv-1009")).toEqual([])
  })

  it.each([
    ["Delete", "Delete this comment?", "The comment couldn’t be deleted"],
    ["Delete thread", "Delete this thread?", "The thread couldn’t be deleted"]
  ])("says when %s didn't work, and brings it back", async (item, title, problem) => {
    await openPage("/invoices/inv-1009", "ada")
    lose("DELETE", /\/comments\//)
    await pick(menu("your", "Oct 21, 2026, 10:00 AM UTC"), item)
    await click((await dialog(title)).getByRole("button", { name: item }))

    expect(await screen.findByText(problem)).toBeDefined()
    expect(await screen.findByText("Six posters? The brief said eight.")).toBeDefined()
  })
})

describe("reactions", () => {
  const reactions = async (text: string) =>
    within((await screen.findByText(text)).closest(".comment")!.querySelector<HTMLElement>('[aria-label="Reactions"]')!)
  const text = "Sent along with the design system handoff."

  it("adds one, once per person, until it's taken back", async () => {
    await openPage("/invoices/inv-1012", "grace")
    await waitFor(async () => expect(await reactions(text)).toBeDefined())
    await click((await reactions(text)).getByRole("button", { name: "Add a reaction" }))
    await click(await screen.findByRole("button", { name: "Looking" }))

    const mine = await (await reactions(text)).findByRole("button", { name: "Looking, 1 reaction" })
    expect(mine.getAttribute("aria-pressed")).toBe("true")
    expect((await reactions(text)).queryByRole("button", { name: "Add a reaction" })).toBeNull()
    // Someone who has reacted can't add to another one.
    const others = (await reactions(text)).getByRole("button", { name: "Celebrate, 2 reactions" })
    expect(others.getAttribute("aria-disabled")).toBe("true")
    await click(others)
    await waitFor(() => expect(mine.getAttribute("aria-disabled")).toBe("false"))
    await click(mine)

    await waitFor(async () =>
      expect((await reactions(text)).getByRole("button", { name: "Add a reaction" })).toBe(document.activeElement)
    )
    expect((await reactions(text)).queryByRole("button", { name: /^Looking/ })).toBeNull()
    expect((await reactions(text)).getByRole("button", { name: "Celebrate, 2 reactions" })).toBeDefined()
  })

  it("says who reacted", async () => {
    await openPage("/invoices/inv-1012", "grace")
    await waitFor(async () => expect(await reactions(text)).toBeDefined())
    const chip = (await reactions(text)).getByRole("button", { name: "Celebrate, 2 reactions" })
    act(() => chip.focus())

    expect((await screen.findByText(/^Celebrate from/)).textContent).toMatch(
      /^Celebrate from (Ada Lovelace, Alan Turing|Alan Turing, Ada Lovelace)$/
    )
  })

  it("says when it can't tell who reacted", async () => {
    await openPage("/invoices/inv-1012", "grace")
    await waitFor(async () => expect(await reactions(text)).toBeDefined())
    lose("GET", /\/reactors$/)
    const chip = (await reactions(text)).getByRole("button", { name: "Celebrate, 2 reactions" })
    act(() => chip.focus())

    expect(await screen.findByText("Couldn’t load who reacted")).toBeDefined()
  })

  it("says when they couldn't load, and still shows the comment", async () => {
    lose("GET", /\/api\/apps\/reactions$/)
    await openPage("/invoices/inv-1012", "grace")

    expect(await (await thread(text)).findByText("Reactions couldn’t load.")).toBeDefined()
  })

  /** Picks which of a comment's reactions Ada removes, and gives back the question about it. */
  async function startRemoving(which: string, title: string) {
    await press("More for Grace Hopper’s comment from Nov 2, 2026, 5:20 PM UTC")
    // With the keyboard, since nothing has a place here, and the mouse has to stay near a menu to keep it open.
    await screen.findByRole("menuitem", { name: "Remove reactions" })
    await keys("{ArrowDown}{ArrowRight}")
    await click(await screen.findByRole("menuitem", { name: which }))
    return dialog(title)
  }

  it("lets Ada remove them from a comment, all or one emoji's, once that's confirmed", async () => {
    await openPage("/invoices/inv-1012", "ada")
    await waitFor(async () => expect(await reactions(text)).toBeDefined())
    const question = await startRemoving("All reactions (2)", "Remove all reactions?")
    await click(question.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect((await reactions(text)).getByRole("button", { name: "Celebrate, 2 reactions" })).toBeDefined()

    const connection = lose("DELETE", /\/reactions\//)
    await click(
      (await startRemoving("Celebrate (2)", "Remove all celebrate reactions?")).getByRole("button", {
        name: "Remove reactions"
      })
    )
    expect(await screen.findByText("The reactions couldn’t be removed")).toBeDefined()
    connection.mend()
    await click(
      (await startRemoving("Celebrate (2)", "Remove all celebrate reactions?")).getByRole("button", {
        name: "Remove reactions"
      })
    )

    expect(await screen.findByText("2 reactions removed")).toBeDefined()
    await waitFor(async () => expect((await reactions(text)).queryByRole("button", { name: /^Celebrate/ })).toBeNull())
  })
})

describe("a visitor with a link", () => {
  it("comments as a guest, with a name if they give one", async () => {
    await openPage("/invoices/inv-1012", await visitorOf("inv-1012", "comment"))
    await write(composer, "Thank you, we’ll pay on Friday")
    await type("Your name (optional)", "Kim")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    const mine = await stop("Thank you, we’ll pay on Friday")
    await waitFor(() => expect(textOf(mine)).toContain("Kim Guest commented"))
    await waitFor(async () => expect(await saved("inv-1012")).toHaveLength(2))
    // It's there for the next one too.
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Your name (optional)").value).toBe("Kim"))

    await openPage("/invoices/inv-1012", "grace")
    expect(textOf(await stop("Thank you, we’ll pay on Friday"))).toContain("Kim Guest commented")
  })

  it("is only a guest without a name", async () => {
    await openPage("/invoices/inv-1012", await visitorOf("inv-1012", "comment"))
    await write(composer, "Thank you")
    await click((await boxOf(composer)).getByRole("button", { name: "Comment" }))

    await waitFor(async () => expect(textOf(await stop("Thank you"))).toContain("Guest commented"))
  })

  it("has no mentions, files or audience to choose", async () => {
    await openPage("/invoices/inv-1012", await visitorOf("inv-1012", "comment"))
    await write(composer, "@")
    const box = await boxOf(composer)

    expect(box.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(
      ["Bold", "Italic", "Strikethrough", "Link", "Bulleted list", "Numbered list", "Quote", "Add an emoji", "Comment"]
    )
    expect(screen.queryByRole("list", { name: "People to mention" })).toBeNull()
  })

  it("reads others' comments and their reactions, with names", async () => {
    await openPage("/invoices/inv-1009", await visitorOf("inv-1009", "view"))

    const replies = await thread("Six posters? The brief said eight.")
    expect(replies.getByText(/two were cut in the last round, so six is right\./)).toBeDefined()
    expect(replies.getByText("Alan Turing")).toBeDefined()
    expect(await replies.findByText("Thumbs up, 1 reaction")).toBeDefined()
    expect(replies.queryByRole("button")).toBeNull()
  })

  it("is asked to sign in to comment when the link doesn't let them", async () => {
    await openPage("/invoices/inv-1009", await visitorOf("inv-1009", "view"))

    const link = (await screen.findAllByText("Sign in")).find(
      ({ tagName, className }) => tagName === "A" && className === "text-link"
    )
    expect(link?.parentElement?.textContent).toBe("Sign in to comment on this invoice.")
    expect(link?.getAttribute("href")).toBe("/sign-in?redirect=%2Finvoices%2Finv-1009")
    expect(screen.queryByRole("textbox", { name: composer })).toBeNull()
  })
})

it("gives each person their own name for the reason they gave", async () => {
  const names: Record<Person, string> = {
    ada: "Grace Hopper asked for changes",
    alan: "Grace Hopper asked for changes",
    grace: "You asked for changes"
  }
  for (const who of ["ada", "grace", "alan"] as const) {
    await openPage("/invoices/inv-1005", who)
    const comment = (await screen.findAllByText(/^The quote has 10 product photos/)).find((element) =>
      element.closest("article")
    )
    expect(comment?.closest("li.stop")?.textContent).toContain(names[who])
  }
})
