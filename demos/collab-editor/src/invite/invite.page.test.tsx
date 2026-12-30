// Inviting people, and changing what they may do.
import { btapShortLinksLink } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { day as oneDay, now } from "../../test/clock"
import { openElsewhere } from "../../test/elsewhere"
import { addPage, changeLinks, joinAsGuest, linksOf } from "../../test/openDay"
import { click, fill, openPage, pick, pickFrom, press, resizeTo, wordsIn } from "../../test/page"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { emails } from "../../test/site"
import { network } from "../../test/workers/sockets"
import { getSpace } from "../spaces/spaces.functions"

const day = setUpOpenDay()

/** Lets the page put text on the clipboard, and keeps what it puts there. */
const watchClipboard = () => vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)

/** Opens the invite, and waits for its link. */
async function openInvite(who = day.ada) {
  await openPage("/", who)
  await press("Invite")
  return screen.findByRole("region", { name: "Link" })
}

/** A link as the invite shows it. */
const shown = (address: string) => address.replace("https://btap.app.pages.localhost", "btap.app")

/** The links the server has, by role. */
const savedLinks = async () => {
  const rows = await db.select().from(btapShortLinksLink).where(eq(btapShortLinksLink.subjectId, day.spaceId))
  return Object.fromEntries(
    rows.map(({ metadata, expiresAt }) => {
      const { role, guests } = (typeof metadata === "string" ? JSON.parse(metadata) : metadata) as {
        role: string
        guests: boolean
      }
      return [role, { guests, expiresAt }]
    })
  )
}

/** Someone's row in the invite's list of people. */
const rowOf = async (name: string) => {
  const people = await screen.findByRole("list", { name: "People" })
  const row = within(people)
    .getAllByRole("listitem")
    .find((each) => each.textContent.includes(name))
  if (!row) {
    throw new Error(`${name} isn’t in the list.`)
  }
  return row
}

describe("the invite link", () => {
  it("is copied whole, and shown as people say it", async () => {
    const copied = watchClipboard()
    const link = await openInvite()
    expect(within(link).getByText(/^btap\.app/).textContent).toBe(shown(day.links.writer))

    await press("Copy link")

    expect(await screen.findByText("Link copied")).toBeDefined()
    expect(copied).toHaveBeenCalledWith(day.links.writer)
  })

  it("is another one for each role", async () => {
    const copied = watchClipboard()
    await openInvite()

    await pick("What people with this link can do", "Can view")
    await press("Copy link")

    await waitFor(() => expect(copied).toHaveBeenCalledWith(day.links.viewer))
  })

  it("is shown to copy by hand where the browser doesn't let the page", async () => {
    watchClipboard().mockRejectedValue(new DOMException("Not allowed", "NotAllowedError"))
    await openInvite()

    await press("Copy link")

    expect(await screen.findByText(`Couldn’t copy it. Here it is: ${day.links.writer}`)).toBeDefined()
  })

  it("can end on a day, and never again", async () => {
    await openInvite()

    await pickFrom("Link expires: Never", "In 7 days")
    expect(await screen.findByRole("button", { name: "Link expires: May 19" })).toBeDefined()
    const { writer, viewer } = await savedLinks()
    expect(Math.round(((writer?.expiresAt?.getTime() ?? 0) - now.getTime()) / oneDay)).toBe(7)
    expect(viewer?.expiresAt).toBeNull()

    await pickFrom("Link expires: May 19", "Never")
    expect(await screen.findByRole("button", { name: "Link expires: Never" })).toBeDefined()
    expect((await savedLinks()).writer?.expiresAt).toBeNull()
  })

  it("can ask people for an account", async () => {
    await openInvite()
    const guests = screen.getByRole("switch", { name: "People can join without an account" })
    expect(guests.getAttribute("aria-checked")).toBe("true")

    await click(guests)

    await waitFor(async () => expect((await savedLinks()).writer?.guests).toBe(false))
    await waitFor(() => expect(guests.getAttribute("aria-checked")).toBe("false"))
    expect((await savedLinks()).viewer?.guests).toBe(true)
  })

  it("can get a new address, after asking", async () => {
    await openInvite()
    expect(screen.getByText(shown(day.links.writer))).toBeDefined()

    await press("Reset link")
    const question = await screen.findByRole("alertdialog", { name: "Reset this link?" })
    await click(within(question).getByRole("button", { name: "Reset link" }))

    expect(await screen.findByText("Link reset")).toBeDefined()
    const { writer, viewer } = await linksOf(day.ada, day.spaceId)
    expect(writer).not.toBe(day.links.writer)
    expect(viewer).toBe(day.links.viewer)
    await waitFor(() => expect(screen.getByText(shown(writer))).toBeDefined())
  })

  it("says when a change didn't go through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    await openInvite()
    network.pullTheCable()

    await pickFrom("Link expires: Never", "In 1 day")

    expect(await screen.findByText("The link didn’t change. Check your connection and try again.")).toBeDefined()
    network.putTheCableBack()
    expect((await savedLinks()).writer?.expiresAt).toBeNull()
  })
})

describe("an invite by email", () => {
  it("sends the link for the role that's picked", async () => {
    await openInvite(day.grace)
    await pick("What people with this link can do", "Can comment")

    await fill("Email address", "mary@example.com")
    await press("Send link")

    expect(await screen.findByText("Link sent to mary@example.com")).toBeDefined()
    expect(emails.messages.map(({ to, text }) => [to, text?.includes(day.links.commenter)])).toEqual([
      [[{ email: "mary@example.com" }], true]
    ])
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("")
  })

  it("isn't sent for a link that has expired, and keeps the address", async () => {
    await changeLinks({ expiresAt: now })
    await openInvite()
    expect(await screen.findByRole("button", { name: "Link expires: Expired" })).toBeDefined()

    await fill("Email address", "mary@example.com")
    await press("Send link")

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The link has expired. Choose a later date for it, then send the invite."
    )
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("mary@example.com")
    expect(emails.messages).toEqual([])
  })
})

describe("the people in the space", () => {
  it("say where each of them is", async () => {
    await addPage({ id: "open-day-order", title: "Running order" })
    await openInvite()
    const grace = openElsewhere(day.grace, "open-day-order")
    openElsewhere(day.dorothy, "open-day-order")
    openElsewhere(day.katherine)
    await waitFor(() => expect(grace.status()).toBe("saved"))
    grace.goAfter("Eleven")

    await waitFor(async () => {
      const rows = within(await screen.findByRole("list", { name: "People" })).getAllByRole("listitem")
      expect(rows.map(wordsIn)).toEqual([
        "Ada Lovelace (you)Started this space",
        "Grace HopperWriting in Running orderCan write",
        "Alan Turingalan@example.comCan comment",
        "Katherine JohnsonHere nowCan view",
        "Dorothy VaughanGuest, in Running orderCan write"
      ])
    })
  })

  it("have whoever just came in", async () => {
    await openInvite()
    expect(within(await screen.findByRole("list", { name: "People" })).getAllByRole("listitem")).toHaveLength(5)

    openElsewhere(await joinAsGuest(day.links.writer, "Mary Jackson"))

    await waitFor(async () => expect(wordsIn(await rowOf("Mary Jackson"))).toBe("Mary JacksonGuest, here nowCan write"))
  })

  it("show what everyone may do to someone who didn't start it, with nothing to change", async () => {
    await openInvite(day.grace)

    expect(wordsIn(await rowOf("Alan Turing"))).toBe("Alan Turingalan@example.comCan comment")
    expect(wordsIn(await rowOf("Grace Hopper"))).toBe("Grace Hopper (you)grace@example.comCan write")
    expect(screen.queryByRole("button", { name: /^What .* can do/ })).toBeNull()
  })

  it("can be let do more or less by whoever started it", async () => {
    await openInvite()

    await pickFrom("What Alan can do: Can comment", "Can write")

    expect(await screen.findByRole("button", { name: "What Alan can do: Can write" })).toBeDefined()
    expect(await day.alan.ask(() => getSpace())).toMatchObject({ space: { viewer: { role: "writer" } } })
  })

  it("gets new links for those that would let them do more again", async () => {
    await openInvite()

    await pickFrom("What Grace can do: Can write", "Can comment")

    expect(await screen.findByText("Role changed. Links that let people do more were reset.")).toBeDefined()
    const { writer, commenter } = await linksOf(day.ada, day.spaceId)
    expect(writer).not.toBe(day.links.writer)
    expect(commenter).toBe(day.links.commenter)
    await waitFor(() => expect(screen.getByText(shown(writer))).toBeDefined())
  })

  it("can be taken out, after asking", async () => {
    await openInvite()

    await pickFrom("What Alan can do: Can comment", "Remove from space")
    const question = await screen.findByRole("alertdialog", { name: "Remove Alan?" })
    expect(within(question).getByText(/^They lose every page/).textContent).toBe(
      "They lose every page in this space right away. What they wrote stays. The invite links are reset, so send a new one to anyone who hasn’t joined yet."
    )
    await press("Cancel")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await day.alan.ask(() => getSpace())).toMatchObject({ state: "in" })

    await pickFrom("What Alan can do: Can comment", "Remove from space")
    await press("Remove Alan")

    expect(await screen.findByText("Alan removed")).toBeDefined()
    await waitFor(() => expect(screen.queryByText("Alan Turing")).toBeNull())
    expect(await day.alan.ask(() => getSpace())).toEqual({ state: "nowhere" })
    const { writer } = await linksOf(day.ada, day.spaceId)
    expect(writer).not.toBe(day.links.writer)
    await waitFor(() => expect(screen.getByText(shown(writer))).toBeDefined())
  })
})

describe("on a phone", () => {
  it("opens over the page from below, and closes", async () => {
    resizeTo({ width: 390 })
    await openPage("/", day.ada)
    await press("Invite")
    expect(await screen.findByRole("dialog", { name: "Invite to Open day" })).toBeDefined()

    await press("Close")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("stays open with what's typed when the phone is turned, and then gives the focus back", async () => {
    resizeTo({ width: 390 })
    await openPage("/", day.ada)
    await press("Invite")
    await fill("Email address", "mary@example.com")

    resizeTo({ width: 844, height: 390 })

    expect(screen.getByRole("dialog", { name: "Invite to Open day" })).toBeDefined()
    expect(screen.getByLabelText<HTMLInputElement>("Email address").value).toBe("mary@example.com")
    await press("Close")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Invite" })))
  })
})

it("says so when the link doesn't load", async () => {
  await openPage("/", day.ada)
  network.pullTheCable()

  await press("Invite")

  expect(await screen.findByText("The link didn’t load. Close this and try again.")).toBeDefined()
})
