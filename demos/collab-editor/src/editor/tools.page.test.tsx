// The tools for writing: the "/" menu, the buttons over selected words, links, to-dos and a phone's toolbar.
import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { editorOf, goAfter, pageText, pressKey, select, type } from "../../test/editing"
import { openElsewhere } from "../../test/elsewhere"
import { corner, letter, raiseKeyboard } from "../../test/layout"
import { addPage } from "../../test/openDay"
import { click, fill, openPage, pickFrom, press, resizeTo, wait } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { user } from "../../test/user"

const day = setUpOpenDay()

/** Opens a sample page as someone, with Grace in it too. */
async function openTogether(who = day.ada, id = "open-day-order") {
  await addPage({ id })
  const grace = openElsewhere(day.grace, id)
  await openPage(`/pages/${id}`, who)
  const text = await pageText()
  await waitFor(() => expect(grace.status()).toBe("saved"))
  return { text, grace }
}

const menu = () => screen.queryByRole("listbox", { name: "Blocks" })
const offered = () => within(screen.getByRole("listbox")).getAllByRole("option")
const chosen = () => offered().find((option) => option.getAttribute("aria-selected") === "true")?.textContent
const toolbar = () => screen.queryByRole("toolbar", { name: "Format" })

describe("a “/” on a new line", () => {
  /** Puts the caret on a new line after the title. */
  async function openWithNewLine() {
    const opened = await openTogether()
    await goAfter(opened.text, "Running order")
    await pressKey(opened.text, "Enter")
    return opened
  }

  it("offers every kind of block, right under it", async () => {
    const { text } = await openWithNewLine()

    await type(text, "/")

    expect(offered().map((option) => option.textContent)).toEqual([
      "Heading",
      "To-do list",
      "Numbered list",
      "Quote",
      "Code",
      "Divider"
    ])
    expect(menu()?.style.top).toBe(`${2 * letter.height}px`)
    expect(screen.getByText("Choose a block, or type to filter")).toBeDefined()
    // A screen reader hears what's chosen while the caret stays in the page.
    expect(text.getAttribute("aria-activedescendant")).toBe(offered()[0]?.id)
  })

  it.each([
    ["Heading", "<h2>Doors</h2>"],
    ["Numbered list", "<ol><li><p>Doors</p></li></ol>"],
    ["Quote", "<blockquote><p>Doors</p></blockquote>"],
    ["Code", "<pre><code>Doors</code></pre>"],
    ["Divider", "<hr><p>Doors"]
  ])("puts a %s there for everyone", async (label, html) => {
    const { text, grace } = await openWithNewLine()
    await type(text, "/")

    await click(screen.getByRole("option", { name: label }))
    await type(text, "Doors")

    await waitFor(() => expect(grace.html()).toContain(html))
    expect(grace.sees().words).not.toContain("/")
    expect(menu()).toBeNull()
  })

  it("narrows it down as more is typed, and puts the first one there with Enter", async () => {
    const { text, grace } = await openWithNewLine()

    await type(text, "/li")
    expect(offered().map((option) => option.textContent)).toEqual(["To-do list", "Numbered list"])
    expect(screen.queryByText("Choose a block, or type to filter")).toBeNull()
    await pressKey(text, "Enter")
    await type(text, "Find the key")

    await waitFor(() => expect(grace.html()).toContain('data-checked="false"'))
    expect(grace.sees().words).toMatch(/^Find the key\n/)
  })

  it("is gone through with the arrow keys, around both ends", async () => {
    const { text } = await openWithNewLine()
    await type(text, "/")
    expect(chosen()).toBe("Heading")

    await pressKey(text, "ArrowUp")
    expect(chosen()).toBe("Divider")
    await pressKey(text, "ArrowDown")
    await pressKey(text, "ArrowDown")
    expect(chosen()).toBe("To-do list")
    await user.hover(screen.getByRole("option", { name: "Quote" }))
    expect(chosen()).toBe("Quote")
    // Others' keys still do what they do in the page.
    await pressKey(text, "Shift")
    expect(chosen()).toBe("Quote")
    await pressKey(text, "Enter")
    await waitFor(() => expect(text.querySelector("blockquote")).not.toBeNull())
    expect(screen.queryByRole("listbox", { name: "Blocks" })).toBeNull()
  })

  it("stays a “/” after Escape, and when nothing is called that", async () => {
    const { text, grace } = await openWithNewLine()
    await type(text, "/")
    await pressKey(text, "Escape")
    expect(menu()).toBeNull()
    await type(text, "or")
    expect(menu()).toBeNull()
    await waitFor(() => expect(grace.sees().words).toMatch(/^\/or\n/))

    await pressKey(text, "Enter")
    await type(text, "/xyz")
    expect(menu()).toBeNull()
  })

  it("is only a “/” in the middle of a line, and for the title", async () => {
    const { text } = await openTogether()

    await goAfter(text, "Eleven")
    await type(text, "/")
    expect(menu()).toBeNull()
    await goAfter(text, "Running order")
    await pressKey(text, "Control+a")
    await type(text, "/")
    expect(menu()).toBeNull()
  })
})

describe("the buttons over selected words", () => {
  it("are right above the first of them, or below where the top bar would cover them", async () => {
    const { text } = await openTogether()
    expect(toolbar()).toBeNull()

    await select(text, "sandwiches")
    const place = () => toolbar()?.parentElement?.style
    // Line 3, less the toolbar's own height and a gap.
    expect(place()?.top).toBe(`${3 * letter.height - 56}px`)

    window.scrollTo(0, 150)
    await select(text, "doors open")
    expect(corner.top - 150 + letter.height - 56).toBeLessThan(72)
    expect(place()?.top).toBe(`${2 * letter.height + 10}px`)
    window.scrollTo(0, 0)
  })

  it("wait until the mouse has selected them, also when that's the first thing someone does in the page", async () => {
    const { text } = await openTogether()

    await user.pointer({ target: text, keys: "[MouseLeft>]" })
    await select(text, "sandwiches")
    expect(toolbar()).toBeNull()

    await user.pointer("[/MouseLeft]")
    expect(toolbar()).not.toBeNull()
  })

  it("aren't there for the title", async () => {
    const { text } = await openTogether()

    await select(text, "Running")

    expect(toolbar()).toBeNull()
  })

  it.each([
    ["Bold", "strong"],
    ["Italic", "em"],
    ["Strikethrough", "s"],
    ["Code", "code"]
  ])("make them %s for everyone, and back", async (name, tag) => {
    const { text, grace } = await openTogether()
    await select(text, "sandwiches")
    const button = await screen.findByRole("button", { name })
    expect(button.getAttribute("aria-pressed")).toBe("false")

    await click(button)
    await waitFor(() => expect(grace.html()).toContain(`<${tag}>sandwiches</${tag}>`))
    expect(button.getAttribute("aria-pressed")).toBe("true")
    // The words stay selected for the next button.
    expect(editorOf(text).state.selection.empty).toBe(false)

    await click(button)
    await waitFor(() => expect(grace.html()).not.toContain(`<${tag}>`))
  })

  it("say what kind of block it is, and turn it into another", async () => {
    const { text, grace } = await openTogether()
    await select(text, "sandwiches")

    await pickFrom("Block: Text", "Heading")
    await waitFor(() => expect(grace.html()).toContain("<h2>Noon: sandwiches, if Ada remembers.</h2>"))

    await pickFrom("Block: Heading", "Text")
    await waitFor(() => expect(grace.html()).toContain("<p>Noon: sandwiches, if Ada remembers.</p>"))
  })

  it("are a Tab away, and the arrow keys go through them", async () => {
    const { text } = await openTogether()
    await select(text, "sandwiches")

    await pressKey(text, "Shift+Tab")
    expect(toolbar()?.contains(document.activeElement)).not.toBe(true)
    await select(text, "sandwiches")
    await pressKey(text, "Tab")
    const focused = () => document.activeElement?.getAttribute("aria-label")
    expect(focused()).toBe("Block: Text")
    // The browser stops showing what's selected, so the page does.
    expect(document.querySelectorAll(".sheet .marks .selected")).toHaveLength(1)

    await pressKey(document.activeElement as Element, "ArrowRight")
    expect(focused()).toBe("Bold")
    await pressKey(document.activeElement as Element, "ArrowLeft")
    await pressKey(document.activeElement as Element, "ArrowLeft")
    expect(focused()).toBe("Comment")
    await pressKey(document.activeElement as Element, "ArrowRight")
    expect(focused()).toBe("Block: Text")
    await pressKey(document.activeElement as Element, "Escape")
    await waitFor(() => expect(document.activeElement).toBe(text))
  })

  it("go when the page isn't used anymore", async () => {
    const { text } = await openTogether()
    await select(text, "sandwiches")
    expect(toolbar()).not.toBeNull()

    await act(async () => screen.getByRole("button", { name: /^Comments/ }).focus())

    expect(toolbar()).toBeNull()
  })
})

describe("a link", () => {
  const link = async (address: string) => {
    await click(await screen.findByRole("button", { name: "Link" }))
    await fill("Link address", address)
    await press("Save link")
  }

  it.each([
    ["btap.app/menu", "https://btap.app/menu"],
    [" http://btap.app ", "http://btap.app"],
    ["mailto:ada@example.com", "mailto:ada@example.com"],
    ["ada@example.com", "mailto:ada@example.com"],
    ["/pages/open-day-plan", "/pages/open-day-plan"]
  ])("to “%s” goes to %s", async (typed, address) => {
    const { text, grace } = await openTogether()
    await select(text, "sandwiches")

    await link(typed)

    await waitFor(() => expect(grace.html()).toMatch(new RegExp(`<a [^>]*href="${address}"[^>]*>sandwiches</a>`)))
    expect(document.activeElement).toBe(text)
  })

  it("can be changed from anywhere in it, and taken off", async () => {
    const { text, grace } = await openTogether()
    await select(text, "sandwiches, if Ada")
    await link("btap.app/menu")
    await waitFor(() => expect(grace.html()).toContain("btap.app/menu"))

    await select(text, "if")
    const button = await screen.findByRole("button", { name: "Link" })
    expect(button.getAttribute("aria-pressed")).toBe("true")
    await click(button)
    expect((await screen.findByLabelText<HTMLInputElement>("Link address")).value).toBe("https://btap.app/menu")
    await fill("Link address", "btap.app/lunch")
    await press("Save link")
    await waitFor(() =>
      expect(grace.html()).toMatch(/<a [^>]*href="https:\/\/btap\.app\/lunch"[^>]*>sandwiches, if Ada<\/a>/)
    )

    await select(text, "if")
    await link("")
    await waitFor(() => expect(grace.html()).not.toContain("<a "))
    expect(grace.html()).toContain("Noon: sandwiches, if Ada remembers.")
  })

  it("isn't made after Escape", async () => {
    const { text, grace } = await openTogether()
    await select(text, "sandwiches")
    await click(await screen.findByRole("button", { name: "Link" }))
    await fill("Link address", "btap.app")

    await pressKey(await screen.findByLabelText("Link address"), "Escape")

    expect(screen.queryByLabelText("Link address")).toBeNull()
    expect(toolbar()).not.toBeNull()
    await wait(500)
    expect(grace.html()).not.toContain("<a ")
  })
})

describe("someone who can't write", () => {
  it("has no buttons at all when they can only look", async () => {
    const { text } = await openTogether(day.katherine)

    await select(text, "sandwiches")

    expect(toolbar()).toBeNull()
  })

  it("has only the one to comment when they can do that", async () => {
    const { text } = await openTogether(day.alan)

    await select(text, "sandwiches")

    expect(
      within(toolbar() as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Comment"])
  })
})

describe("a to-do", () => {
  it("is done for everyone when someone checks it", async () => {
    const { grace } = await openTogether(day.ada, "open-day-plan")
    const box = screen.getAllByRole<HTMLInputElement>("checkbox").find(({ checked }) => !checked) as HTMLInputElement
    const name = box.getAttribute("aria-label") ?? ""
    const done = () => (grace.html().match(/data-checked="true"/g) ?? []).length
    const before = done()

    await click(box)

    await waitFor(() => expect(done()).toBe(before + 1))
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name }).checked).toBe(true)
  })

  it("can't be checked by someone who only reads", async () => {
    await openTogether(day.katherine, "open-day-plan")

    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox")
    expect(boxes.length).toBeGreaterThan(0)
    expect(boxes.every(({ disabled }) => disabled)).toBe(true)
  })
})

describe("on a phone", () => {
  it("the buttons are at the bottom while someone writes, right above the keyboard", async () => {
    resizeTo({ width: 390, height: 700 })
    raiseKeyboard(0)
    const { text } = await openTogether()
    expect(toolbar()).toBeNull()
    await goAfter(text, "Eleven")

    const bottom = () => toolbar()?.parentElement?.style.bottom
    expect(bottom()).toBe("0px")
    expect(screen.queryByRole("button", { name: "Comment" })).toBeNull()

    act(() => raiseKeyboard(300))
    expect(bottom()).toBe("300px")

    await select(text, "sandwiches")
    expect(await screen.findByRole("button", { name: "Comment" })).toBeDefined()
  })

  it("someone who only comments has nothing there until they've selected words", async () => {
    resizeTo({ width: 390 })
    const { text } = await openTogether(day.alan)
    await goAfter(text, "Eleven")
    expect(toolbar()).toBeNull()

    await select(text, "sandwiches")

    expect(toolbar()).not.toBeNull()
  })
})
