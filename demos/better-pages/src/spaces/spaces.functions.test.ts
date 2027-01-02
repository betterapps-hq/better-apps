import { btapShortLinksLink } from "@schema"
import { describe, expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { Browser } from "../../test/browser"
import { day as oneDay, now, setTime } from "../../test/clock"
import { addPage, changeLinks, joinAsGuest, linksOf, signUp } from "../../test/openDay"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { emails, failEmails } from "../../test/site"
import { spaceSubject } from "../subjects"
import type { InvitedRole } from "./roles"
import {
  createSpace,
  getJoinDetails,
  getSpace,
  inviteByEmail,
  joinSpace,
  openSpace,
  removePerson,
  renewLink,
  setRole
} from "./spaces.functions"

const day = setUpOpenDay()

/** The space someone has open. */
async function spaceOf(browser: Browser) {
  const answer = await browser.ask(() => getSpace())
  if (answer.state !== "in") {
    throw new Error(`They’re ${answer.state}.`)
  }
  return answer.space
}

/** What everyone may do, by their first names. */
const rolesIn = async (browser: Browser) =>
  Object.fromEntries((await spaceOf(browser)).people.map(({ name, role }) => [name.split(" ")[0], role]))

/** Opens an invite link and joins, and returns why that didn't work, if it didn't. */
async function joinWith(browser: Browser, link: string, name?: string) {
  await browser.fetch(link)
  return browser.ask(() => joinSpace({ data: { spaceId: day.spaceId, name } }))
}

describe("the space someone has open", () => {
  it("has its people in the order they joined, with a guest's address left out", async () => {
    const { name, viewer, people } = await spaceOf(day.grace)

    expect(name).toBe("Open day")
    expect(viewer).toEqual({
      id: day.grace.id,
      name: "Grace Hopper",
      isGuest: false,
      email: "grace@example.com",
      role: "writer"
    })
    expect(people.map((person) => [person.name, person.email, person.role])).toEqual([
      ["Ada Lovelace", "ada@example.com", "owner"],
      ["Grace Hopper", "grace@example.com", "writer"],
      ["Alan Turing", "alan@example.com", "commenter"],
      ["Katherine Johnson", "katherine@example.com", "viewer"],
      ["Dorothy Vaughan", null, "writer"]
    ])
  })

  it.each([
    ["only comments", "alan"],
    ["only looks", "katherine"],
    ["writes as a guest", "dorothy"]
  ] as const)("keeps everyone's address from someone who %s", async (_, who) => {
    const { people, viewer } = await spaceOf(day[who])

    const known = people.flatMap(({ id, email }) => (email && id !== day[who].id ? [email] : []))
    expect(known).toEqual([])
    expect(viewer.email).toBe(who === "dorothy" ? null : day[who].email)
  })

  it("lists the page that changed last first", async () => {
    await addPage({ title: "Plan", changedAt: new Date(now.getTime() - oneDay) })
    await addPage({ title: "Questions", changedAt: now })

    const { pages } = await spaceOf(day.ada)

    expect(pages.map(({ title }) => title)).toEqual(["Questions", "Plan"])
  })

  it("isn't there for a visitor, or for someone who's in none", async () => {
    expect(await new Browser().ask(() => getSpace())).toEqual({ state: "signed-out" })
    expect(await day.noor.ask(() => getSpace())).toEqual({ state: "nowhere" })
  })

  it("is another of theirs once they're taken out of it", async () => {
    await day.grace.ask(() => createSpace({ data: { name: "Bletchley" } }))
    await day.grace.ask(() => openSpace({ data: { spaceId: day.spaceId } }))
    await day.ada.ask(() => removePerson({ data: { userId: day.grace.id } }))

    expect((await spaceOf(day.grace)).name).toBe("Bletchley")
  })
})

describe("starting a space", () => {
  it("makes whoever starts it its owner, and opens it", async () => {
    expect(await day.noor.ask(() => createSpace({ data: { name: "  Night school " } }))).toEqual({
      ok: true,
      value: null
    })

    const { name, people, pages } = await spaceOf(day.noor)
    expect(name).toBe("Night school")
    expect(people.map(({ id, role }) => [id, role])).toEqual([[day.noor.id, "owner"]])
    expect(pages).toEqual([])
  })

  it("makes an invite link for each role, with the space's name in it", async () => {
    await day.noor.ask(() => createSpace({ data: { name: "Müller & Søn, 2026" } }))
    const { id } = await spaceOf(day.noor)

    const links = await linksOf(day.noor, id)

    expect(Object.keys(links).toSorted()).toEqual(["commenter", "viewer", "writer"])
    for (const link of Object.values(links)) {
      expect(link).toMatch(/^https:\/\/btap\.app\.pages\.localhost\/s\/muller-s-n-2026-[a-z0-9]{12}$/)
    }
  })

  it("calls the link of a space with no Latin letters in its name “space”", async () => {
    await day.noor.ask(() => createSpace({ data: { name: "開放日" } }))
    const { id } = await spaceOf(day.noor)

    expect((await linksOf(day.noor, id)).writer).toMatch(/\/s\/space-[a-z0-9]{12}$/)
  })

  it("takes an account", async () => {
    const refused = { ok: false, message: "Sign in to start a space." }

    expect(await new Browser().ask(() => createSpace({ data: { name: "Mine" } }))).toEqual(refused)
    expect(await day.dorothy.ask(() => createSpace({ data: { name: "Mine" } }))).toEqual(refused)
  })

  it.each(["", "   ", "x".repeat(61)])("takes a name of 1 to 60 letters, and not “%s”", async (name) => {
    await expect(day.noor.ask(() => createSpace({ data: { name } }))).rejects.toThrow("name")
  })
})

describe("opening another space", () => {
  it("only opens one that the person is in", async () => {
    await day.noor.ask(() => createSpace({ data: { name: "Night school" } }))
    const { id } = await spaceOf(day.noor)

    expect(await day.ada.ask(() => openSpace({ data: { spaceId: id } }))).toBe(false)
    expect(await new Browser().ask(() => openSpace({ data: { spaceId: id } }))).toBe(false)
    expect((await spaceOf(day.ada)).name).toBe("Open day")
  })
})

describe("the page behind an invite link", () => {
  const detailsFor = async (browser: Browser) => browser.ask(() => getJoinDetails({ data: { spaceId: day.spaceId } }))

  it("tells a visitor who started the space, who's in it and what the link lets them do", async () => {
    await addPage({ title: "Plan", words: "Doors at ten" })
    const visitor = new Browser()
    await visitor.fetch(day.links.commenter)

    expect(await detailsFor(visitor)).toMatchObject({
      space: { id: day.spaceId, name: "Open day" },
      guests: true,
      role: "commenter",
      owner: "Ada Lovelace",
      isAnyoneHere: false,
      people: [
        { name: "Ada Lovelace", place: 0 },
        { name: "Grace Hopper", place: 1 },
        { name: "Alan Turing", place: 2 },
        { name: "Katherine Johnson", place: 3 },
        { name: "Dorothy Vaughan", place: 4 }
      ],
      page: { title: "Plan", words: "Doors at ten" },
      isMember: false,
      isUpgrade: false,
      signedInAs: null,
      guestName: null
    })
  })

  it("says nothing to someone who has no link, or whose link has ended", async () => {
    const visitor = new Browser()
    expect(await detailsFor(visitor)).toBeNull()

    await visitor.fetch(day.links.writer)
    await changeLinks({ expiresAt: new Date(now.getTime() - 1) })
    expect(await detailsFor(visitor)).toBeNull()
  })

  it("keeps the pages from visitors when the link doesn't take guests", async () => {
    await addPage({ title: "Plan" })
    await changeLinks({ metadata: { role: "writer", guests: false } })
    const visitor = new Browser()
    await visitor.fetch(day.links.writer)

    expect(await detailsFor(visitor)).toMatchObject({ guests: false, page: null })
  })

  it("knows who's signed in, and what a guest called themselves", async () => {
    await day.noor.fetch(day.links.viewer)
    expect(await detailsFor(day.noor)).toMatchObject({ signedInAs: "Noor Khan", guestName: null })
    expect(await detailsFor(day.dorothy)).toMatchObject({ signedInAs: null, guestName: "Dorothy Vaughan" })
  })

  it.each<[InvitedRole, boolean]>([
    ["writer", true],
    ["commenter", false],
    ["viewer", false]
  ])("tells a commenter whether a link for a %s gives them more: %s", async (role, isUpgrade) => {
    await day.alan.fetch(day.links[role])

    expect(await detailsFor(day.alan)).toMatchObject({ isMember: true, isUpgrade, role })
  })
})

describe("joining", () => {
  it.each<InvitedRole>(["writer", "commenter", "viewer"])("gives someone the role of a link for a %s", async (role) => {
    expect(await joinWith(day.noor, day.links[role])).toBeNull()

    expect((await spaceOf(day.noor)).viewer).toMatchObject({ name: "Noor Khan", role })
  })

  it("takes a guest by the name they give", async () => {
    const guest = await joinAsGuest(day.links.commenter, "  Mary Jackson ")

    expect((await spaceOf(guest)).viewer).toEqual({
      id: guest.id,
      name: "Mary Jackson",
      isGuest: true,
      email: null,
      role: "commenter"
    })
  })

  it("lets someone do more with a better link, and never less", async () => {
    await joinWith(day.alan, day.links.writer)
    await joinWith(day.grace, day.links.viewer)
    await joinWith(day.ada, day.links.viewer)

    expect(await rolesIn(day.ada)).toMatchObject({ Ada: "owner", Grace: "writer", Alan: "writer" })
  })

  it("takes a link that still works", async () => {
    const ended = "This link doesn’t work anymore. Ask for a new one."
    expect(await day.noor.ask(() => joinSpace({ data: { spaceId: day.spaceId } }))).toBe(ended)

    await day.noor.fetch(day.links.writer)
    await changeLinks({ enabled: false })
    expect(await day.noor.ask(() => joinSpace({ data: { spaceId: day.spaceId } }))).toBe(ended)
  })

  it("takes someone who's signed in, even as a guest", async () => {
    expect(await joinWith(new Browser(), day.links.writer, "Mary")).toBe("Sign in to join this space.")
  })

  it("asks a guest for an account when the link doesn't take guests", async () => {
    await changeLinks({ metadata: { role: "writer", guests: false } })
    const guest = new Browser()
    await guest.post("/api/auth/sign-in/anonymous")

    expect(await joinWith(guest, day.links.writer, "Mary")).toBe("This link doesn’t work anymore. Ask for a new one.")
    expect(await joinWith(day.noor, day.links.writer)).toBeNull()
  })

  it("keeps a guest's spaces when they make an account", async () => {
    const account = await signUp("Dorothy Vaughan", "dorothy@example.com", day.dorothy)

    expect((await spaceOf(account)).viewer).toEqual({
      id: account.id,
      name: "Dorothy Vaughan",
      isGuest: false,
      email: "dorothy@example.com",
      role: "writer"
    })
    expect(Object.keys(await rolesIn(day.ada))).toEqual(["Ada", "Grace", "Alan", "Katherine", "Dorothy"])
  })

  it("keeps the role of an account that's in the guest's space already", async () => {
    await day.dorothy.post("/api/auth/sign-in/email", { email: "alan@example.com", password: "a long password" })

    expect((await spaceOf(day.dorothy)).viewer).toMatchObject({ id: day.alan.id, role: "commenter" })
    expect(Object.keys(await rolesIn(day.ada))).toEqual(["Ada", "Grace", "Alan", "Katherine"])
  })
})

describe("what people may do", () => {
  it("is up to whoever started the space", async () => {
    await day.ada.ask(() => setRole({ data: { userId: day.grace.id, role: "viewer" } }))
    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    expect(await rolesIn(day.ada)).toEqual({ Ada: "owner", Grace: "viewer", Katherine: "viewer", Dorothy: "writer" })
    expect(await day.alan.ask(() => getSpace())).toEqual({ state: "nowhere" })
  })

  it("ends the links that someone who's taken out came in with", async () => {
    await day.alan.fetch(day.links.commenter)
    await day.dorothy.fetch(day.links.writer)
    await changeLinks({ metadata: { role: "writer", guests: false } }, day.links.writer)
    const changed = await db.select().from(btapShortLinksLink).where(eq(btapShortLinksLink.subjectId, day.spaceId))

    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    const ended = "This link doesn’t work anymore. Ask for a new one."
    expect(await day.alan.ask(() => joinSpace({ data: { spaceId: day.spaceId } }))).toBe(ended)
    expect(await joinWith(day.alan, day.links.commenter)).toBe(ended)
    // Everyone else gets in with the new ones, which keep what was chosen for the old ones.
    const links = await linksOf(day.ada, day.spaceId)
    expect(Object.keys(links).toSorted()).toEqual(["commenter", "viewer", "writer"])
    expect(await joinWith(day.noor, links.commenter)).toBeNull()
    const rows = await db.select().from(btapShortLinksLink).where(eq(btapShortLinksLink.subjectId, day.spaceId))
    expect(rows).toHaveLength(3)
    expect(rows.map(({ metadata }) => metadata)).toEqual(
      expect.arrayContaining(changed.map(({ metadata }) => metadata))
    )
  })

  it("keeps a link off that was turned off, also when it's reset on its own", async () => {
    const readLinks = async () =>
      db.select().from(btapShortLinksLink).where(eq(btapShortLinksLink.subjectId, day.spaceId))
    const before = await readLinks()
    await changeLinks({ enabled: false }, day.links.writer)

    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))
    await day.ada.ask(() => renewLink({ data: { role: "writer" } }))

    const after = await readLinks()
    expect(after.filter(({ id }) => before.some((old) => old.id === id))).toEqual([])
    expect(after.map(({ enabled, metadata }) => ({ enabled, metadata }))).toEqual(
      expect.arrayContaining([
        { enabled: false, metadata: { role: "writer", guests: true } },
        { enabled: true, metadata: { role: "commenter", guests: true } },
        { enabled: true, metadata: { role: "viewer", guests: true } }
      ])
    )
    expect(after).toHaveLength(3)
  })

  it("takes someone out when the space has a link that nobody chose a role for", async () => {
    const made = await day.ada.fetch("/api/apps/short-links", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: spaceSubject(day.spaceId), owner: "org" })
    })
    expect(made.ok).toBe(true)

    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    expect(await rolesIn(day.ada)).not.toHaveProperty("Alan")
  })

  it("ends the links that give more than someone may do from now on, and no others", async () => {
    await day.ada.ask(() => setRole({ data: { userId: day.grace.id, role: "commenter" } }))

    expect(await joinWith(day.grace, day.links.writer)).toBe("This link doesn’t work anymore. Ask for a new one.")
    expect(await rolesIn(day.ada)).toMatchObject({ Grace: "commenter" })
    const links = await linksOf(day.ada, day.spaceId)
    expect(links).toMatchObject({ commenter: day.links.commenter, viewer: day.links.viewer })

    await day.ada.ask(() => setRole({ data: { userId: day.grace.id, role: "writer" } }))
    expect(await linksOf(day.ada, day.spaceId)).toEqual(links)
  })

  it("ends one link on its own, also when it has expired", async () => {
    await changeLinks({ expiresAt: now })

    await day.grace.ask(() => renewLink({ data: { role: "viewer" } }))

    const { viewer, writer } = await linksOf(day.ada, day.spaceId)
    expect(viewer).not.toBe(day.links.viewer)
    expect(writer).toBe(day.links.writer)
    setTime(now.getTime() + 2000)
    expect(await joinWith(day.noor, viewer)).toBe("This link doesn’t work anymore. Ask for a new one.")
    expect(await day.alan.ask(() => renewLink({ data: { role: "viewer" } }))).toMatchObject({ ok: false })
  })

  it("has every page ask again who may open it, also those that nobody seems to have open", async () => {
    const { rooms } = await import("../server/app.server")
    const pageId = await addPage({ title: "Plan" })
    const fence = vi.spyOn(rooms, "fence")

    await day.ada.ask(() => removePerson({ data: { userId: day.alan.id } }))

    expect(fence).toHaveBeenCalledWith(expect.objectContaining({ subjectId: pageId, subjectType: "page" }))
  })

  it("can't be changed by anyone else", async () => {
    const refused = { ok: false, message: "You can’t change this. Ask whoever started the space." }

    expect(await day.grace.ask(() => setRole({ data: { userId: day.alan.id, role: "writer" } }))).toEqual(refused)
    expect(await day.grace.ask(() => removePerson({ data: { userId: day.ada.id } }))).toEqual(refused)
    expect(await day.noor.ask(() => removePerson({ data: { userId: day.ada.id } }))).toEqual({
      ok: false,
      message: "Sign in again to change this space."
    })
    expect(await rolesIn(day.ada)).toMatchObject({ Ada: "owner", Alan: "commenter" })
  })

  it("leaves the owner the owner", async () => {
    await day.ada.ask(() => setRole({ data: { userId: day.ada.id, role: "viewer" } }))
    await day.ada.ask(() => removePerson({ data: { userId: day.ada.id } }))

    expect(await rolesIn(day.ada)).toMatchObject({ Ada: "owner" })
  })
})

describe("inviting by email", () => {
  it("sends the link for the role", async () => {
    await day.grace.ask(() => inviteByEmail({ data: { email: "mary@example.com", role: "commenter" } }))

    expect(emails.messages.map(({ to, subject, text }) => ({ to, subject, text }))).toEqual([
      {
        to: [{ email: "mary@example.com" }],
        subject: "Grace Hopper invited you to Open day",
        text: `Grace Hopper invited you to Open day on Better Pages.\n\nCome in here:\n${day.links.commenter}`
      }
    ])
  })

  it("sends nothing once the link has expired", async () => {
    await changeLinks({ expiresAt: now })

    expect(await day.ada.ask(() => inviteByEmail({ data: { email: "mary@example.com", role: "writer" } }))).toEqual({
      ok: false,
      message: "The link has expired. Choose a later date for it, then send the invite."
    })
    expect(emails.messages).toEqual([])
  })

  it("says so when the email can't be sent", async () => {
    failEmails()

    expect(await day.ada.ask(() => inviteByEmail({ data: { email: "mary@example.com", role: "writer" } }))).toEqual({
      ok: false,
      message: "The invite couldn’t be sent. Copy the link and send it yourself."
    })
    expect(emails.messages).toEqual([])
  })

  it("is for people who may write", async () => {
    expect(await day.alan.ask(() => inviteByEmail({ data: { email: "mary@example.com", role: "viewer" } }))).toEqual({
      ok: false,
      message: "You can’t change this. Ask whoever started the space."
    })
    expect(emails.messages).toEqual([])
  })
})
