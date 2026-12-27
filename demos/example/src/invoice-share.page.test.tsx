// The Share dialog: making links to an invoice, who each lets in, and where they were opened.
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { hold, lose } from "../test/network"
import { bookkeeping, signInTo } from "../test/organizations"
import { click, dialog, itemsIn, openPage, press, textOf } from "../test/page"
import { shareInvoice as share } from "../test/steps"
import { call, Visitor } from "../test/visitor"

const noLinks = "You haven’t made a link to this invoice yet."

/** Has Alan make a link to the invoice, and gives back its address. */
const shareInvoice = async (access: Parameters<typeof share>[1]) => (await share("inv-1013", access, "alan")).address

const links = async () => within(await screen.findByRole("region", { name: "Links to this invoice" }))

/** What each link in the dialog says, without its address. */
const described = async () =>
  (await (await links()).findAllByText(/\. (Not opened yet|Opened \d+ times?, last .+)\.$/)).map(textOf)

/** Opens the Share dialog of an invoice, as Alan. */
async function openShare() {
  await openPage("/invoices/inv-1013", "alan")
  await press("Share")
  return dialog("Share INV-1013")
}

/** The address of a link as the page shows it. */
const shown = (address: string) => `btap.app${new URL(address).pathname}`

/** Opens a link in a new browser. */
const openLink = async (address: string, sent?: Parameters<Visitor["send"]>[1]) => new Visitor().send(address, sent)

describe("making a link", () => {
  it("is only for the organization unless anyone is let in, and copies the new link", async () => {
    const form = await openShare()
    expect(await form.findByText(noLinks)).toBeDefined()
    await click(form.getByRole("button", { name: "Create link" }))

    expect(await screen.findByText("Link copied")).toBeDefined()
    expect(await described()).toEqual(["Only your organization can view. Not opened yet."])
    const address = await navigator.clipboard.readText()
    expect((await links()).getByText(shown(address))).toBeDefined()
    expect((await openLink(address)).headers.get("location")).toContain("/invoices/inv-1013")

    // Grace is in the studio too, but not while in Hopper Bookkeeping.
    const outsider = await signInTo(bookkeeping, "grace")
    await outsider.send(address)
    await openPage("/invoices/inv-1013", outsider)
    expect(await screen.findByText("Invoice not found")).toBeDefined()
  })

  it("lets people comment only when they can view", async () => {
    const form = await openShare()
    const view = form.getByRole("switch", { name: "Anyone with the link can view" })
    const comment = form.getByRole("switch", { name: "Anyone with the link can comment" })
    const states = () => [view, comment].map((element) => element.getAttribute("aria-checked"))
    expect(states()).toEqual(["false", "false"])

    await click(view)
    expect(states()).toEqual(["true", "false"])
    await click(view)
    expect(states()).toEqual(["false", "false"])
    await click(comment)
    expect(states()).toEqual(["true", "true"])
    await click(form.getByText("Anyone with the link can comment"))
    expect(states()).toEqual(["true", "false"])
    await click(form.getByRole("button", { name: "Create link" }))
    await waitFor(async () => expect(await described()).toEqual(["Anyone with the link can view. Not opened yet."]))

    await click(comment)
    await click(view)
    expect(states()).toEqual(["false", "false"])
    await click(comment)
    await click(form.getByRole("button", { name: "Create link" }))
    await waitFor(async () =>
      expect((await described()).toSorted()).toEqual([
        "Anyone with the link can view and comment. Not opened yet.",
        "Anyone with the link can view. Not opened yet."
      ])
    )
  })

  it("makes one link, however often the button is pressed", async () => {
    const form = await openShare()
    const requests = hold("POST", /\/short-links$/)
    const button = form.getByRole("button", { name: "Create link" })
    await click(button)
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("true"))
    await click(button)
    requests.letGo()

    expect(await described()).toHaveLength(1)
    expect(requests.count).toBe(1)
  })

  it("says when a link couldn't be made", async () => {
    const form = await openShare()
    lose("POST", /\/short-links$/)
    await click(form.getByRole("button", { name: "Create link" }))

    expect(await screen.findByText("The link couldn’t be created")).toBeDefined()
    expect(form.getByText(noLinks)).toBeDefined()
  })

  it("gives the address to copy by hand when the browser won't", async () => {
    const form = await openShare()
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Not allowed"))
    await click(form.getByRole("button", { name: "Create link" }))

    const problem = await screen.findByText("The link couldn’t be copied")
    const [address] = writeText.mock.calls[0]!
    expect(within(problem.parentElement!).getByText(address)).toBeDefined()
    writeText.mockRestore()
  })
})

describe("a link", () => {
  it("is listed for whoever made it, and for the owner", async () => {
    await openPage("/invoices/inv-1013", "ada")
    await press("Share")
    expect(await screen.findByText("No links to this invoice yet.")).toBeDefined()
    const address = await shareInvoice("view")
    await openPage("/invoices/inv-1013", "ada")
    await press("Share")
    expect(await (await links()).findByText(shown(address))).toBeDefined()
    await openPage("/invoices/inv-1013", "grace")
    await press("Share")
    expect(await screen.findByText(noLinks)).toBeDefined()

    await openShare()
    expect(await (await links()).findByText(shown(address))).toBeDefined()
  })

  it("is copied again from its row", async () => {
    const address = await shareInvoice("view")
    await navigator.clipboard.writeText("")
    await openShare()
    await press(`Copy ${shown(address)}`)

    expect(await screen.findByText("Link copied")).toBeDefined()
    expect(await navigator.clipboard.readText()).toBe(address)
  })

  it("stops opening when it's off, and opens again when it's on", async () => {
    const address = await shareInvoice("view")
    const form = await openShare()
    const toggle = await form.findByRole("switch", { name: `Link ${shown(address)}` })
    await click(toggle)
    await waitFor(async () => expect(await described()).toEqual(["Off, so it doesn’t open. Not opened yet."]))
    await waitFor(async () => expect((await openLink(address)).status).toBe(404))

    // The word beside the switch works like a label.
    await click(form.getByText("Off"))
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))
    await waitFor(async () => expect((await openLink(address)).status).toBe(302))
  })

  it("is deleted for everyone once that's confirmed", async () => {
    const address = await shareInvoice("view")
    await openShare()
    await press(`Delete ${shown(address)}`)
    const confirmation = await dialog("Delete this link?")
    expect(confirmation.getByText(`${shown(address)} will stop working for everyone who has it.`)).toBeDefined()
    await click(confirmation.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete this link?" })).toBeNull())
    expect((await openLink(address)).status).toBe(302)

    await press(`Delete ${shown(address)}`)
    await click((await dialog("Delete this link?")).getByRole("button", { name: "Delete link" }))
    expect(await screen.findByText(noLinks)).toBeDefined()
    await waitFor(async () => expect((await openLink(address)).status).toBe(404))
  })

  it("says when it couldn't be changed or deleted, and stays as it was", async () => {
    const address = await shareInvoice("view")
    const form = await openShare()
    const toggle = await form.findByRole("switch", { name: `Link ${shown(address)}` })
    lose("PATCH", /\/short-links\//)
    lose("DELETE", /\/short-links\//)
    await click(toggle)
    expect(await screen.findByText("The link couldn’t be changed")).toBeDefined()
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))

    await press(`Delete ${shown(address)}`)
    await click((await dialog("Delete this link?")).getByRole("button", { name: "Delete link" }))
    expect(await screen.findByText("The link couldn’t be deleted")).toBeDefined()
    expect((await links()).getByText(shown(address))).toBeDefined()
  })

  it("is on a later page when there are many", async () => {
    for (let count = 0; count < 26; count += 1) {
      await shareInvoice("view")
    }
    await openShare()
    const before = (await described()).length
    expect(before).toBeLessThan(26)
    await press("Show more links")

    await waitFor(async () => expect(await described()).toHaveLength(26))
    expect(screen.queryByRole("button", { name: "Show more links" })).toBeNull()
  })
})

describe("where links were opened", () => {
  const activity = async () => within(await screen.findByRole("region", { name: "Last 30 days" }))

  /** Each breakdown, with what it counts. */
  const counted = async (title: string) => {
    const heading = await (await activity()).findByRole("heading", { name: title })
    return itemsIn(heading.nextElementSibling!)
  }

  it("counts each country, site and domain, and whether it let them in", async () => {
    const address = await shareInvoice("view")
    vi.setSystemTime("2026-11-06T12:20:00Z")
    await openLink(address, { cf: { country: "DE" }, headers: { referer: "https://news.example/today" } })
    await openLink(address, { cf: { country: "DE" } })
    await openLink(address, { cf: { country: "T1" } })
    await openShare()

    expect(await (await activity()).findByText("Opened 3 times.")).toBeDefined()
    expect(await counted("Countries")).toEqual(["Germany2 opens", "T11 open"])
    expect(await counted("Referring sites")).toEqual(["Direct or hidden2 opens", "news.example1 open"])
    expect(await counted("Domains")).toEqual(["btap.app3 opens"])
    expect(await counted("Access")).toEqual(["Gave access3 opens"])
    expect(await described()).toEqual([
      "Anyone with the link can view. Opened 3 times, last Nov 6, 2026, 12:20 PM UTC."
    ])
  })

  it("tells links that give access from ones that only lead to the invoice", async () => {
    await openLink(await shareInvoice("view"))
    const { body } = await call("alan", "POST /short-links", {
      target: { subjectType: "invoice", subjectId: "inv-1013" },
      metadata: { canComment: false }
    })
    await openLink(body.link.shortUrl)
    await openLink(body.link.shortUrl)
    await openShare()

    expect(await counted("Access")).toEqual(["Opened2 opens", "Gave access1 open"])
    expect(await counted("Countries")).toEqual(["Unknown3 opens"])
  })

  it("leaves out what's older than 30 days", async () => {
    vi.setSystemTime("2026-10-01T12:00:00Z")
    const address = await shareInvoice("view")
    await openLink(address)
    vi.setSystemTime("2026-11-06T12:00:00Z")
    await openShare()

    expect(await (await activity()).findByText("Not opened in the last 30 days.")).toBeDefined()
  })

  it("says when it couldn't load, beside the links", async () => {
    const address = await shareInvoice("view")
    lose("GET", /\/short-links\/click-breakdown$/)
    await openShare()

    expect(await (await activity()).findByText("Activity couldn’t load. Try again in a moment.")).toBeDefined()
    expect((await links()).getByText(shown(address))).toBeDefined()
  })
})

it("says when the links couldn't load", async () => {
  lose("GET", /\/short-links$/)
  await openShare()

  expect(await (await links()).findByText(/^Links couldn’t load\./)).toBeDefined()
})

it("isn't there for someone without an account", async () => {
  const visitor = new Visitor()
  await visitor.send(await shareInvoice("comment"))
  await openPage("/invoices/inv-1013", visitor)

  expect(screen.getByRole("heading", { name: "Timeline" })).toBeDefined()
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull()
  expect((await call(visitor, "GET /short-links?subjectType=invoice&subjectId=inv-1013")).status).toBe(401)
})
