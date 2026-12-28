// The files on an invoice and in its comments: adding, watching them upload, ordering and deleting them.
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test"
import { clearTroubles, hold, lose, replace } from "../test/network"
import { click, dialog, itemsIn, keys, openPage, pick, pickFiles, press, write } from "../test/page"
import { visitorOf } from "../test/steps"
import { call } from "../test/visitor"

const pdf = (name: string) => new File([`%PDF-1.7 ${name}`], name, { type: "application/pdf" })
const text = (name: string) => new File(["Billed as agreed."], name, { type: "text/plain" })

const panel = async () => screen.findByRole("region", { name: "Files" })
const addButton = async () => within(await panel()).findByRole("button", { name: /^Add files/ })

/** The names of the files on the invoice, in order. */
const names = () =>
  within(screen.queryByRole("list", { name: "Files on this invoice" }) ?? document.createElement("ul"))
    .queryAllByRole("link")
    .map((link) => link.textContent.replace(", opens in a new tab", ""))

const saved = async (id: string) => {
  const { body } = await call("ada", `GET /attachments?subjectType=invoice&subjectIds=${id}`)
  return body.files[id].map(({ name }: { name: string }) => name)
}

/** Sending a file's bytes, once the server has said where they go. */
const bytes = /\/files\/[^/]+\/content$/

/** Waits for a screen reader to say something about the files. */
const heard = async (message: string) => {
  const statuses = within(await panel()).getAllByRole("status")
  await waitFor(() => expect(statuses.map(({ textContent }) => textContent).join("")).toContain(message))
}

/**
 * Holds back what the page says about uploads until it's let go. The page waits 150 ms for what else happens, to say it
 * all together, and files can finish further apart than that on a slow computer.
 */
function holdWords() {
  const start = globalThis.setTimeout
  let say: (() => void) | undefined
  const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation((run, delay, ...values) => {
    if (delay !== 150) {
      return start(run, delay, ...values)
    }
    say = run
    return start(() => undefined)
  })
  onTestFinished(() =>  timers.mockRestore())
  return {
    letGo() {
      timers.mockRestore()
      expect(say).toBeDefined()
      say?.()
    }
  }
}

/** Whether a button opens the browser's window to pick files in. */
async function opensPicker(button: HTMLElement) {
  const open = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue()
  await click(button)
  const { length } = open.mock.calls
  open.mockRestore()
  return length === 1
}

/** Opens an invoice as Alan, and adds files to it one at a time, so they're in this order. */
async function openWith(...files: File[]) {
  await openPage("/invoices/inv-1013", "alan")
  for (const [index, file] of files.entries()) {
    await pickFiles(await panel(), file)
    await waitFor(() => expect(names()).toHaveLength(index + 1))
  }
  await heard(`${files.at(-1)?.name} uploaded.`)
}

describe("adding files to an invoice", () => {
  it("says what it takes, and lists what was added with its kind and size", async () => {
    await openPage("/invoices/inv-1013", "alan")
    expect((await addButton()).textContent).toBe(
      "Add files or drop them here PDFs, images, text files and CSV files, up to 10 MB each. No more than 10 files."
    )
    expect(await opensPicker(await addButton())).toBe(true)
    const words = holdWords()
    await pickFiles(
      await panel(),
      pdf("quote.pdf"),
      text("notes.txt"),
      new File(["a,b"], "hours.csv", { type: "text/csv" })
    )

    // They're in the order that they finished in.
    await waitFor(() => expect(names().toSorted()).toEqual(["hours.csv", "notes.txt", "quote.pdf"]))
    expect(itemsIn(screen.getByRole("list", { name: "Files on this invoice" })).toSorted()).toEqual([
      "hours.csv, opens in a new tabCSV, 3 bytes",
      "notes.txt, opens in a new tabText, 17 bytes",
      "quote.pdf, opens in a new tabPDF, 18 bytes"
    ])
    expect(await saved("inv-1013")).toEqual(names())
    // What happens at once is said together, so no file goes unheard. Each has finished once its upload's row is gone.
    await waitFor(() => expect(screen.queryByRole("list", { name: "Uploads" })).toBeNull())
    words.letGo()
    for (const name of names()) {
      await heard(`${name} uploaded.`)
    }
  })

  it("takes files dropped on the panel, and stands out while they're dragged over the page", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const files = [pdf("quote.pdf")]
    const button = await addButton()
    fireEvent.dragOver(document.body, { dataTransfer: { files, types: ["Files"] } })
    await waitFor(() => expect(button.textContent).toContain("Drop to add"))
    fireEvent.drop(button, { dataTransfer: { files, types: ["Files"] } })

    await waitFor(() => expect(names()).toEqual(["quote.pdf"]))
    expect(button.textContent).toContain("Add files or drop them here")
  })

  it("doesn't stand out for anything else that's dragged, such as words from the page", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const button = await addButton()
    fireEvent.dragOver(document.body, { dataTransfer: { files: [], types: ["text/plain"] } })

    expect(button.textContent).not.toContain("Drop to add")
  })

  it("ignores files dropped anywhere else, instead of leaving the page for them", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await panel()
    const isHandled = !fireEvent.drop(document.body, { dataTransfer: { files: [pdf("quote.pdf")], types: ["Files"] } })

    expect(isHandled).toBe(true)
    // Text dragged into a field still goes there.
    expect(fireEvent.drop(document.body, { dataTransfer: { files: [], types: ["text/plain"] } })).toBe(true)
    expect(await saved("inv-1013")).toEqual([])
  })

  it("shows how far each upload is, and can stop it", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const upload = hold("PUT", bytes)
    await pickFiles(await panel(), new File(["x".repeat(2000)], "notes.txt", { type: "text/plain" }))
    const uploads = within(await screen.findByRole("list", { name: "Uploads" }))
    expect(await uploads.findByText("1000 bytes of 2 KB")).toBeDefined()
    expect(uploads.getByRole("progressbar", { name: "Uploading notes.txt" }).getAttribute("aria-valuenow")).toBe("50")
    await heard("Uploading 1 file.")

    await click(uploads.getByRole("button", { name: "Stop uploading notes.txt" }))
    await waitFor(() => expect(screen.queryByRole("list", { name: "Uploads" })).toBeNull())
    expect(document.activeElement).toBe(await addButton())
    upload.letGo()
    expect(await saved("inv-1013")).toEqual([])
  })

  it("tries again by itself when the connection was lost, and by hand when there was no room", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const connection = lose("PUT", bytes)
    await pickFiles(await panel(), pdf("quote.pdf"))
    expect(await screen.findByText("Trying again soon")).toBeDefined()
    connection.mend()
    vi.setSystemTime(Date.now() + 1000)
    await waitFor(() => expect(names()).toEqual(["quote.pdf"]))

    replace("POST", /\/attachments\/files$/, () =>
      Response.json({ error: { code: "TOO_MANY_FILES", message: "This holds up to 1 file" } }, { status: 409 })
    )
    await pickFiles(await panel(), text("notes.txt"))
    const uploads = within(await screen.findByRole("list", { name: "Uploads" }))
    expect(await uploads.findByText("Couldn’t upload")).toBeDefined()
    expect(uploads.getByText("notes.txt couldn’t upload. This holds up to 1 file.")).toBeDefined()
    await heard("notes.txt couldn’t upload. This holds up to 1 file.")

    clearTroubles()
    await click(uploads.getByRole("button", { name: "Try uploading notes.txt again" }))
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Stop uploading notes.txt")
    await waitFor(() => expect(names()).toEqual(["quote.pdf", "notes.txt"]))
    // The upload's row is gone, and its focused button with it.
    expect(document.activeElement).toBe(await addButton())
  })

  it("refuses what an invoice doesn't take, and says why", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await pickFiles(await panel(), new File(["PK"], "photos.zip", { type: "application/zip" }), text("notes.txt"))

    const uploads = within(await screen.findByRole("list", { name: "Uploads" }))
    expect(await uploads.findByText(/^photos\.zip couldn’t upload\./)).toBeDefined()
    await waitFor(() => expect(names()).toEqual(["notes.txt"]))
    await click(uploads.getByRole("button", { name: "Dismiss photos.zip" }))
    await waitFor(() => expect(screen.queryByRole("list", { name: "Uploads" })).toBeNull())
  })

  it("takes no more than ten, and says so before anyone tries", async () => {
    const files = Array.from({ length: 9 }, (_, index) => text(`${index + 1}.txt`))
    await openWith(...files)
    await pickFiles(await panel(), text("10.txt"), text("11.txt"))

    expect(await screen.findByText(/^11\.txt couldn’t upload\. .*This invoice holds up to 10 files\.$/)).toBeDefined()
    await waitFor(() => expect(names()).toHaveLength(10))
    const button = await addButton()
    expect(button.textContent).toContain("This invoice has 10 files, the most it can hold.")
    expect(button.getAttribute("aria-disabled")).toBe("true")
    expect(await opensPicker(button)).toBe(false)
    fireEvent.dragOver(document.body, { dataTransfer: { files, types: ["Files"] } })
    fireEvent.drop(button, { dataTransfer: { files: [text("12.txt")], types: ["Files"] } })
    expect(button.textContent).toContain("Add files or drop them here")
    // One that's picked after it is refused in words, and by then the dropped one would show too.
    await pickFiles(await panel(), text("13.txt"))
    await screen.findByText(/^13\.txt couldn’t upload\./)
    const refused = itemsIn(screen.getByRole("list", { name: "Uploads" })).map((item) => item.slice(0, 6))
    expect(refused).toEqual(["11.txt", "13.txt"])
    expect(await saved("inv-1013")).toHaveLength(10)
  })
})

describe("an invoice's files", () => {
  it("move up and down, for everyone, with the focus on what moved", async () => {
    await openWith(text("first.txt"), text("second.txt"), text("third.txt"))
    await press("More for first.txt")
    // The first can't go further up.
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Download",
      "Move down",
      "Delete"
    ])
    await click(screen.getByRole("menuitem", { name: "Move down" }))
    await waitFor(() => expect(names()).toEqual(["second.txt", "first.txt", "third.txt"]))
    await heard("Moved first.txt to position 2 of 3")
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("More for first.txt"))

    await pick("More for third.txt", "Move up")
    await waitFor(async () => expect(await saved("inv-1013")).toEqual(["second.txt", "third.txt", "first.txt"]))
  })

  it("download from their menu, and open from their name", async () => {
    await openWith(text("notes.txt"))
    const leave = vi.spyOn(window.location, "assign").mockReturnValue()
    const address = screen.getByRole("link", { name: /^notes\.txt/ }).getAttribute("href")!
    await pick("More for notes.txt", "Download")

    expect(leave).toHaveBeenCalledWith(`${address}?download=true`)
    leave.mockRestore()
  })

  it("show a picture of an image that browsers can show", async () => {
    await openWith(
      new File(["png"], "photo.png", { type: "image/png" }),
      new File(["tiff"], "scan.tiff", { type: "image/tiff" })
    )
    const [photo, scan] = [...screen.getByRole("list", { name: "Files on this invoice" }).children]

    const address = within(photo as HTMLElement)
      .getByRole("link")
      .getAttribute("href")
    expect(photo?.querySelector("img")?.getAttribute("src")).toBe(address)
    expect(scan?.querySelector("img")).toBeNull()
  })

  it("are deleted by whoever added them, once they confirm", async () => {
    await openWith(text("notes.txt"), text("quote.txt"))
    await pick("More for notes.txt", "Delete")
    const confirmation = await dialog("Delete notes.txt?")
    expect(
      confirmation.getByText("It’s deleted for everyone who can see this invoice. This can’t be undone.")
    ).toBeDefined()
    await click(confirmation.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(names()).toEqual(["notes.txt", "quote.txt"])

    await pick("More for notes.txt", "Delete")
    await click((await dialog("Delete notes.txt?")).getByRole("button", { name: "Delete file" }))
    await waitFor(() => expect(names()).toEqual(["quote.txt"]))
    await heard("Deleted notes.txt")
    await waitFor(async () => expect(document.activeElement).toBe(await addButton()))
    expect(await saved("inv-1013")).toEqual(["quote.txt"])
  })

  it("can't be deleted by anyone else but Ada", async () => {
    await openWith(text("notes.txt"))
    const itemsFor = async (who: "grace" | "ada") => {
      await openPage("/invoices/inv-1013", who)
      await press("More for notes.txt")
      return (await screen.findAllByRole("menuitem")).map((item) => item.textContent)
    }

    expect(await itemsFor("grace")).toEqual(["Download"])
    expect(await itemsFor("ada")).toEqual(["Download", "Delete"])
  })

  it("come back when they couldn't be deleted, with the reason", async () => {
    await openWith(text("notes.txt"))
    lose("DELETE", /\/attachments\//)
    await pick("More for notes.txt", "Delete")
    await click((await dialog("Delete notes.txt?")).getByRole("button", { name: "Delete file" }))

    expect(await within(await panel()).findByRole("alert")).toBeDefined()
    expect(names()).toEqual(["notes.txt"])
  })

  it("aren't shown to a visitor with a link", async () => {
    await openWith(text("notes.txt"))
    await openPage("/invoices/inv-1013", await visitorOf("inv-1013", "comment"))

    expect(screen.getByRole("heading", { name: "Timeline" })).toBeDefined()
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull()
    expect(screen.queryByText("notes.txt")).toBeNull()
  })
})

describe("files in a comment", () => {
  const composer = "Comment on the invoice"
  const form = async () => (await screen.findByRole("textbox", { name: composer })).closest("form")!
  const commentsOn = async (id: string) =>
    (await call("ada", `GET /comments/threads?subjectType=invoice&subjectId=${id}`)).body.threads
  const picked = async () => within(await screen.findByRole("list", { name: "Files to attach" }))

  it("upload while it's written, and go with it", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Here's the signed quote")
    await pickFiles(await form(), pdf("quote.pdf"))
    expect(await (await picked()).findByText("PDF, 18 bytes")).toBeDefined()
    await click(within(await form()).getByRole("button", { name: "Comment" }))

    const comment = (await screen.findByText("Here's the signed quote")).closest("article")!
    const files = await within(comment).findByRole("list", { name: "Attached files" })
    expect(itemsIn(files)).toEqual(["quote.pdf, opens in a new tabPDF, 18 bytes"])
    expect(screen.queryByRole("list", { name: "Files to attach" })).toBeNull()

    await openPage("/invoices/inv-1013", "grace")
    expect(await screen.findByRole("link", { name: /^quote\.pdf/ })).toBeDefined()
  })

  it("keep the comment from being posted until they're there", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const upload = hold("PUT", bytes)
    await write(composer, "Here's the signed quote")
    await pickFiles(await form(), pdf("quote.pdf"))
    await click(await within(await form()).findByRole("button", { name: "Uploading" }))
    expect(screen.getByText("Files are still uploading.", { exact: false })).toBeDefined()
    expect(await commentsOn("inv-1013")).toEqual([])

    upload.letGo()
    await click(await within(await form()).findByRole("button", { name: "Comment" }))
    expect(await screen.findByRole("list", { name: "Attached files" })).toBeDefined()
  })

  it("can be taken out again, with the focus back on the paperclip", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await pickFiles(await form(), pdf("quote.pdf"))
    await click(await (await picked()).findByRole("button", { name: "Remove quote.pdf" }))

    await waitFor(() => expect(screen.queryByRole("list", { name: "Files to attach" })).toBeNull())
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Attach files")
  })

  it("are PDFs and images, and four at most", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await pickFiles(await form(), text("notes.txt"))
    expect(await screen.findByText(/^notes\.txt couldn’t upload\./)).toBeDefined()
    await pickFiles(await form(), ...[1, 2, 3, 4, 5].map((number) => pdf(`${number}.pdf`)))

    expect(await screen.findByText(/^5\.pdf couldn’t upload\. .*A comment holds up to 4 files\.$/)).toBeDefined()
    const paperclip = await screen.findByRole("button", { name: "Attach files, 4 at most" })
    expect(paperclip.getAttribute("aria-disabled")).toBe("true")
    expect(await opensPicker(paperclip)).toBe(false)
  })

  it("keep a reply open while it has one, and leave the focus in it", async () => {
    await openPage("/invoices/inv-1012", "ada")
    await click((await screen.findAllByRole("button", { name: "Reply" }))[0]!)
    const box = await screen.findByRole("textbox", { name: "Reply to Grace Hopper" })
    await pickFiles(box.closest("form")!, pdf("quote.pdf"))
    const remove = await (await picked()).findByRole("button", { name: "Remove quote.pdf" })
    await click(box)
    await keys("{Escape}")
    expect(screen.getByRole("textbox", { name: "Reply to Grace Hopper" })).toBe(box)
    await click(remove)

    await waitFor(() => expect(screen.queryByRole("list", { name: "Files to attach" })).toBeNull())
    await waitFor(() => expect(box.closest("form")!.contains(document.activeElement)).toBe(true))
  })

  it("come from what's pasted, unless there's text to paste too", async () => {
    await openPage("/invoices/inv-1013", "alan")
    const box = await write(composer, "Look:")
    const image = new File(["png"], "photo.png", { type: "image/png" })
    fireEvent.paste(box, { clipboardData: { files: [image], types: ["Files"], getData: () => "" } })
    expect(await (await picked()).findByText("photo.png")).toBeDefined()

    const cells = new File(["png"], "cells.png", { type: "image/png" })
    fireEvent.paste(box, {
      clipboardData: {
        files: [cells],
        types: ["Files", "text/plain"],
        getData: (type: string) => (type === "text/plain" ? "12" : "")
      }
    })
    expect(screen.queryByText("cells.png")).toBeNull()
  })

  it("say when they couldn't be attached, and leave the comment", async () => {
    await openPage("/invoices/inv-1013", "alan")
    await write(composer, "Here's the signed quote")
    await pickFiles(await form(), pdf("quote.pdf"))
    await (await picked()).findByText("PDF, 18 bytes")
    lose("POST", /\/attachments\//)
    await click(within(await form()).getByRole("button", { name: "Comment" }))

    expect(await screen.findByText("The files couldn’t be attached")).toBeDefined()
    expect(await screen.findByText("Here's the signed quote")).toBeDefined()
  })
})
