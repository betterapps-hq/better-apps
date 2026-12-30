// Writing a comment: people to mention, files that go with it, and emojis.
import { mentionToken } from "@better-apps/mentions"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { clientOf, commentOn, replyIn } from "../../test/client"
import { second } from "../../test/clock"
import { goToEnd, pressKey, type } from "../../test/editing"
import { addPage, joinAsGuest } from "../../test/openDay"
import { click, findItem, openPage, press, resizeTo, wait, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { finishWork } from "../../test/site"
import { user } from "../../test/user"
import { getSpace, removePerson } from "../spaces/spaces.functions"

const day = setUpOpenDay()

const pageId = "open-day-order"

/** Opens Grace's thread on "sandwiches" as Ada, and gives back where a reply is written. */
async function openReply() {
  await addPage({ id: pageId, title: "Running order" })
  const { thread } = await commentOn(day.grace, pageId, "sandwiches", "Cheese or ham?")
  await openPage(`/pages/${pageId}?thread=${thread.id}`, day.ada)
  const field = await screen.findByRole("textbox", { name: "Reply" })
  await goToEnd(field)
  const form = field.closest("form") as HTMLFormElement
  return { thread, field, form }
}

/** What the last comment in a thread has as its text. */
async function lastText(threadId: string) {
  const { comments } = await clientOf(day.grace).comments.listComments({ threadId })
  return comments.at(-1)?.text
}

const messages = () => [...document.querySelectorAll(".messages > li")]

const people = () => screen.queryByRole("list", { name: "People to mention" })

/** The people to choose from, with "*" before the one Enter picks. */
const choices = () =>
  within(people() ?? document.createElement("ul"))
    .queryAllByRole("button")
    .map((choice) => `${choice.getAttribute("aria-current") ? "*" : ""}${wordsIn(choice)}`)

const plan = () => new File(["x".repeat(2048)], "plan.pdf", { type: "application/pdf" })

const chosen = () => screen.queryByRole("list", { name: "Files to send" })

describe("what isn't sent yet", () => {
  it.each([
    ["a window gets as narrow as a phone", { width: 1024 }, { width: 390 }],
    ["a phone is turned on its side", { width: 390 }, { width: 844, height: 390 }]
  ])("stays when %s, and back", async (_, before, after) => {
    resizeTo(before)
    const { thread, field, form } = await openReply()
    const film = new File(["film"], "film.mp4", { type: "video/mp4" })
    fireEvent.drop(form, { dataTransfer: { files: [plan(), film] } })
    await waitFor(() => expect(chosen()?.textContent).toContain("plan.pdf2 KB"))
    await type(field, "Half a reply")
    const files = chosen()?.textContent

    for (const size of [after, before]) {
      resizeTo(size)
      expect(screen.getByRole("textbox", { name: "Reply" })).toBe(field)
      expect(field.textContent).toBe("Half a reply")
      expect(chosen()?.textContent).toBe(files)
    }

    await pressKey(field, "Control+Enter")
    await waitFor(async () => expect(await lastText(thread.id)).toBe("Half a reply"))
    expect((await screen.findByRole("list", { name: "Files" })).textContent).toBe("plan.pdf2 KB")
  })

  it("stays when it changes a comment", async () => {
    const { thread } = await openReply()
    await replyIn(day.ada, thread.id, "Ham")
    await openPage(`/pages/${pageId}?thread=${thread.id}`, day.ada)
    await screen.findByText("Ham")
    await click(screen.getAllByRole("button", { name: "More" }).at(-1) as HTMLElement)
    await click(await findItem("Edit"))
    const field = await screen.findByRole("textbox", { name: "Edit comment" })
    await goToEnd(field)
    await type(field, " and cheese")

    resizeTo({ width: 390 })

    expect(screen.getByRole("textbox", { name: "Edit comment" }).textContent).toBe("Ham and cheese")
  })
})

describe("mentioning someone", () => {
  it("lists people after @, narrowed by what's typed, and Enter picks one", async () => {
    const { thread, field } = await openReply()

    await type(field, "Ask @")
    await waitFor(() =>
      expect(choices()).toEqual(["*Alan Turing", "Dorothy Vaughan", "Grace Hopper", "Katherine Johnson"])
    )
    await type(field, "gr")
    await waitFor(() => expect(choices()).toEqual(["*Grace Hopper"]))
    expect(screen.getByText("Grace Hopper, 1 of 1. Enter picks.")).toBeDefined()
    await pressKey(field, "Enter")
    expect(field.textContent).toBe("Ask @Grace ")
    expect(people()).toBeNull()
    await type(field, "about it.")
    await pressKey(field, "Control+Enter")

    await waitFor(() =>
      expect(
        messages()
          .map((message) => wordsIn(message))
          .at(-1)
      ).toContain("Ask @Grace about it.")
    )
    expect(await lastText(thread.id)).toBe(`Ask ${mentionToken(day.grace.id)} about it.`)
    await finishWork()
    const answer = await day.grace.ask(() => getSpace())
    expect(answer).toMatchObject({ space: { mentions: [{ pageId, text: "Ask @Grace about it.", isNew: true }] } })
  })

  it("moves through people with the arrow keys, around the ends, and Tab picks one", async () => {
    const { field } = await openReply()
    await type(field, "@")
    await waitFor(() => expect(choices()).toHaveLength(4))

    await pressKey(field, "ArrowDown")
    expect(choices()[1]).toBe("*Dorothy Vaughan")
    await pressKey(field, "ArrowUp")
    await pressKey(field, "ArrowUp")
    expect(choices()[3]).toBe("*Katherine Johnson")
    await pressKey(field, "ArrowDown")
    expect(choices()[0]).toBe("*Alan Turing")
    await pressKey(field, "Tab")

    expect(field.textContent).toBe("@Alan ")
  })

  it("picks someone with the mouse", async () => {
    const { field } = await openReply()
    await type(field, "@")
    await waitFor(() => expect(choices()).toHaveLength(4))
    const katherine = within(people() as HTMLElement).getByRole("button", { name: "Katherine Johnson" })

    await user.hover(katherine)
    expect(choices()[3]).toBe("*Katherine Johnson")
    await click(katherine)

    expect(field.textContent).toBe("@Katherine ")
  })

  it("doesn't find a guest by the email address made up for them", async () => {
    const { field } = await openReply()
    await type(field, "@")
    await waitFor(() => expect(choices()).toContain("Dorothy Vaughan"))

    await type(field, "anonymous")

    await waitFor(() => expect(people()).toBeNull())
  })

  it("closes the list with Escape, and it stays closed for that @", async () => {
    const { field } = await openReply()
    await type(field, "@")
    await waitFor(() => expect(choices()).toHaveLength(4))

    await pressKey(field, "Escape")
    await type(field, "gr")
    expect(people()).toBeNull()
    expect(field.textContent).toBe("@gr")

    await type(field, " @gr")
    await waitFor(() => expect(choices()).toEqual(["*Grace Hopper"]))
  })

  it("leaves Enter to whoever is still composing a letter", async () => {
    const { field } = await openReply()
    await type(field, "@gr")
    await waitFor(() => expect(choices()).toEqual(["*Grace Hopper"]))

    fireEvent.compositionStart(field)
    fireEvent.keyDown(field, { key: "Enter", code: "Enter", isComposing: true })

    expect(choices()).toEqual(["*Grace Hopper"])
    expect(field.textContent).not.toContain("@Grace")
  })

  it("isn't started by an email address", async () => {
    const { field } = await openReply()

    await type(field, "Write to grace@")
    await type(field, "a")

    expect(people()).toBeNull()
  })

  it("starts with its button too, apart from the word before it", async () => {
    const { field, form } = await openReply()
    await press("Mention someone", within(form))
    expect(field.textContent).toBe("@")
    await waitFor(() => expect(choices()).toHaveLength(4))
    await pressKey(field, "Enter")
    await type(field, "and")

    await press("Mention someone", within(form))

    expect(field.textContent).toBe("@Alan and @")
  })

  it("isn't in the way of posting while the list is open", async () => {
    const { thread, field } = await openReply()
    await type(field, "Ask @gr")
    await waitFor(() => expect(choices()).toEqual(["*Grace Hopper"]))

    await pressKey(field, "Control+Enter")

    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(await lastText(thread.id)).toBe("Ask @gr")
  })

  it("offers nobody while people can't be looked up, and takes the comment all the same", async () => {
    const { thread, field } = await openReply()
    const { fetch } = day.ada
    const lookedUp = vi.spyOn(day.ada, "fetch").mockImplementation(async (address, init) => {
      if (String(address).includes("mention-suggestions")) {
        throw new TypeError("Failed to fetch")
      }
      return fetch(address, init)
    })
    await type(field, "Ask @grace")
    await waitFor(() => expect(lookedUp).toHaveBeenCalled())
    await wait(second)
    expect(people()).toBeNull()

    await pressKey(field, "Control+Enter")

    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(await lastText(thread.id)).toBe("Ask @grace")
  })

  it("shows at most five people", async () => {
    await joinAsGuest(day.links.viewer, "Mary Jackson")
    await joinAsGuest(day.links.viewer, "Annie Easley")
    const { field } = await openReply()

    await type(field, "@")

    await waitFor(() => expect(choices()).toHaveLength(5))
  })

  it("keeps who's mentioned readable once they've left", async () => {
    const { thread, field } = await openReply()
    await type(field, "@alan")
    await waitFor(() => expect(choices()).toEqual(["*Alan Turing"]))
    await pressKey(field, "Enter")
    await pressKey(field, "Control+Enter")
    await waitFor(() => expect(messages()).toHaveLength(2))
    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    await openPage(`/pages/${pageId}?thread=${thread.id}`, day.grace)

    await waitFor(() => expect(wordsIn(messages()[1] as Element)).toMatch(/@Alan$/))
  })
})

describe("what people type", () => {
  it("stays as they typed it, on as many lines", async () => {
    const { thread, field } = await openReply()

    await type(field, "Mail info@[museum]")
    await pressKey(field, "Enter")
    await type(field, "or call.")
    await pressKey(field, "Shift+Enter")
    await type(field, "Thanks!")
    await pressKey(field, "Control+Enter")

    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(await lastText(thread.id)).toBe("Mail info\\@[museum]\nor call.\nThanks!")
    expect(messages()[1]?.querySelector(".comment-text")?.textContent).toBe("Mail info@[museum]\nor call.\nThanks!")
  })
})

describe("files with a comment", () => {
  const photo = () => new File(["a photo"], "photo.png", { type: "image/png" })

  it("go along with it, and open for everyone in the space", async () => {
    const { field, form } = await openReply()
    const picker = form.querySelector("input[type=file]") as HTMLInputElement
    await waitFor(() => expect(picker.accept).toBe("application/pdf,image/*,text/plain"))
    const picked = vi.spyOn(picker, "click")
    await press("Add files", within(form))
    expect(picked).toHaveBeenCalledTimes(1)
    await user.upload(picker, [plan(), photo()])

    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KBphoto.png1 KB"))
    await goToEnd(field)
    await type(field, "Here it is.")
    await pressKey(field, "Control+Enter")

    const files = await screen.findByRole("list", { name: "Files" })
    await waitFor(() => expect(within(files).getAllByRole("link")).toHaveLength(2))
    expect(chosen()).toBeNull()
    const [first, second] = within(files).getAllByRole("link")
    expect(first?.textContent).toBe("plan.pdf2 KB")
    expect(second?.querySelector("img")?.getAttribute("src")).toBe(second?.getAttribute("href"))
    const answer = await day.grace.fetch(second?.getAttribute("href") ?? "")
    expect(await answer.text()).toBe("a photo")
  })

  it("can be dropped on it or pasted, but text that's pasted stays text", async () => {
    const { field, form } = await openReply()

    expect(fireEvent.dragOver(form)).toBe(false)
    fireEvent.drop(form, { dataTransfer: { files: [plan()] } })
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KB"))
    fireEvent.paste(field, { clipboardData: { files: [photo()], types: ["Files"], getData: () => "" } })
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KBphoto.png1 KB"))
    fireEvent.paste(field, {
      clipboardData: {
        files: [photo()],
        types: ["text/plain", "Files"],
        getData: (kind: string) => (kind === "text/plain" ? "Words" : "")
      }
    })

    await waitFor(() => expect(field.textContent).toBe("Words"))
    expect(within(chosen() as HTMLElement).getAllByRole("listitem")).toHaveLength(2)
  })

  it("are four at most, and the first four go along when there are more", async () => {
    const { field, form } = await openReply()
    const picker = form.querySelector("input[type=file]") as HTMLInputElement
    await waitFor(() => expect(picker.accept).not.toBe(""))
    const note = (name: string) => new File([name], `${name}.txt`, { type: "text/plain" })
    fireEvent.drop(form, { dataTransfer: { files: ["1", "2", "3"].map(note) } })
    await waitFor(() => expect(chosen()?.textContent).toBe("1.txt1 KB2.txt1 KB3.txt1 KB"))
    expect(within(form).queryByRole("alert")).toBeNull()

    fireEvent.drop(form, { dataTransfer: { files: ["4", "5"].map(note) } })
    await waitFor(() => expect(chosen()?.textContent).toBe("1.txt1 KB2.txt1 KB3.txt1 KB4.txt1 KB"))
    expect(within(form).getByRole("alert").textContent).toBe(
      "A comment can have up to 4 files, so the rest weren’t added."
    )
    await type(field, "Here they are.")
    await pressKey(field, "Control+Enter")

    const files = await screen.findByRole("list", { name: "Files" })
    await waitFor(() => expect(within(files).getAllByRole("link")).toHaveLength(4))
    expect(screen.queryByText("The files weren’t added to your comment")).toBeNull()
  })

  it("can be taken off again", async () => {
    const { thread, field, form } = await openReply()
    fireEvent.drop(form, { dataTransfer: { files: [plan(), photo()] } })
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KBphoto.png1 KB"))

    await press("Remove plan.pdf")
    await goToEnd(field)
    await type(field, "Only a photo.")
    await pressKey(field, "Control+Enter")

    const files = await screen.findByRole("list", { name: "Files" })
    expect(
      within(files)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["photo.png1 KB"])
    expect(await lastText(thread.id)).toBe("Only a photo.")
  })

  it("say why they can't go along", async () => {
    const { form } = await openReply()
    const film = new File(["film"], "film.mp4", { type: "video/mp4" })
    const poster = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "poster.png", { type: "image/png" })

    fireEvent.drop(form, { dataTransfer: { files: [film, poster] } })

    await waitFor(() =>
      expect(screen.queryAllByRole("alert").map((reason) => reason.textContent)).toEqual([
        "Files of type video/mp4 aren't allowed here.",
        "It’s too large. Files can be up to 10 MB."
      ])
    )
  })

  it("hold the comment back until they're there", async () => {
    const { field, form } = await openReply()
    const { fetch } = day.ada
    let arrive = () => undefined as void
    const wait = new Promise<void>((resolve) => {
      arrive = resolve
    })
    vi.spyOn(day.ada, "fetch").mockImplementation(async (address, init) => {
      if (init?.method === "PUT") {
        await wait
      }
      return fetch(address, init)
    })
    fireEvent.drop(form, { dataTransfer: { files: [plan()] } })
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdfUploading, 0%"))

    await type(field, "Here it is.")
    await pressKey(field, "Control+Enter")
    expect(field.textContent).toBe("Here it is.")
    expect(within(form).getByRole("button", { name: "Reply" }).getAttribute("aria-disabled")).toBe("true")
    arrive()
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KB"))
    await pressKey(field, "Control+Enter")

    await waitFor(() => expect(messages()).toHaveLength(2))
  })

  it("leave the comment there when they couldn't be added, which an alert says", async () => {
    const { field, form } = await openReply()
    fireEvent.drop(form, { dataTransfer: { files: [plan()] } })
    await waitFor(() => expect(chosen()?.textContent).toBe("plan.pdf2 KB"))
    const { fetch } = day.ada
    vi.spyOn(day.ada, "fetch").mockImplementation(async (address, init) => {
      if (String(address).includes("/attachments")) {
        throw new TypeError("Failed to fetch")
      }
      return fetch(address, init)
    })

    await type(field, "Here it is.")
    await pressKey(field, "Control+Enter")

    expect(await screen.findByText("The files weren’t added to your comment")).toBeDefined()
    expect(messages()).toHaveLength(2)
  })

  it("aren't added to a comment that's being changed", async () => {
    const { thread } = await openReply()
    await replyIn(day.ada, thread.id, "Ham.")
    await openPage(`/pages/${pageId}?thread=${thread.id}`, day.ada)
    await waitFor(() => expect(messages()).toHaveLength(2))
    await click(await within(messages()[1] as HTMLElement).findByRole("button", { name: "More" }))
    await click(await findItem("Edit"))
    const form = (await screen.findByRole("textbox", { name: "Edit comment" })).closest("form") as HTMLFormElement

    expect(within(form).queryByRole("button", { name: "Add files" })).toBeNull()
    fireEvent.drop(form, { dataTransfer: { files: [plan()] } })

    expect(chosen()).toBeNull()
  })
})

describe("the emojis", () => {
  it("are gone through with the arrow keys, and go where the caret is", async () => {
    const { field, form } = await openReply()
    await type(field, "Yes ")
    await press("Add an emoji", within(form))
    const picker = await screen.findByRole("dialog", { name: "Emojis" })
    const emojis = within(picker).getAllByRole("button")
    const at = () => document.activeElement?.getAttribute("aria-label")
    act(() => emojis[0]?.focus())

    await pressKey(emojis[0] as Element, "ArrowRight")
    expect(at()).toBe("Clapping")
    await pressKey(document.activeElement as Element, "ArrowDown")
    expect(at()).toBe("Looking")
    await pressKey(document.activeElement as Element, "ArrowLeft")
    expect(at()).toBe("Grimace")
    await pressKey(document.activeElement as Element, "ArrowUp")
    expect(at()).toBe("Thumbs up")
    await pressKey(document.activeElement as Element, "ArrowUp")
    expect(at()).toBe("Thumbs up")
    await click(within(picker).getByRole("button", { name: "Celebrate" }))

    expect(field.textContent).toBe("Yes 🎉")
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Emojis" })).toBeNull())
  })

  it("close with Escape, back to what was being written", async () => {
    const { field, form } = await openReply()
    await press("Add an emoji", within(form))
    const picker = await screen.findByRole("dialog", { name: "Emojis" })
    act(() => within(picker).getByRole("button", { name: "Thumbs up" }).focus())

    await pressKey(document.activeElement as Element, "Escape")

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Emojis" })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(field))
    expect(field.textContent).toBe("")
  })
})
