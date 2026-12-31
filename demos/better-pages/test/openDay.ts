// The site with a space in it, "Open day", and the people who write there. They all came in the way anyone does.
import { page, btapShortLinksLink } from "@schema"
import type { InvitedRole } from "../src/spaces/roles"
import { Browser } from "./browser"
import { hour, now, setTime, startClock } from "./clock"
import { openSite, type Site } from "./site"
import { db, eq } from "./workers/db"
import { network } from "./workers/sockets"

/** Everyone's password. */
export const password = "a long password"

/** Someone, with the browser they're signed in with. */
export class Person extends Browser {
  readonly id: string
  readonly name: string
  readonly email: string

  constructor(browser: Browser, { id, name, email }: Pick<Person, "id" | "name" | "email">) {
    super(browser.cookies)
    this.id = id
    this.name = name
    this.email = email
  }

  /** The same person, in a browser of their own for each test. */
  again = () => new Person(this, this)
}

/** Makes an account, which signs in with it. */
export async function signUp(name: string, email: string, browser = new Browser()): Promise<Person> {
  const { user } = await browser.post<{ user: { id: string } }>("/api/auth/sign-up/email", { name, email, password })
  return new Person(browser, { id: user.id, name, email })
}

/** The addresses of a space's invite links, by what they let people do. */
export async function linksOf(member: Browser, spaceId: string): Promise<Record<InvitedRole, string>> {
  const response = await member.fetch(`/api/apps/short-links?subjectType=space&subjectId=${spaceId}`)
  const { links } = (await response.json()) as { links: { shortUrl: string; metadata: { role: InvitedRole } }[] }
  return Object.fromEntries(links.map(({ shortUrl, metadata }) => [metadata.role, shortUrl])) as never
}

/** Changes the space's invite links, such as when they end, or only the one at an address. */
export async function changeLinks(
  changes: Partial<typeof btapShortLinksLink.$inferInsert>,
  address?: string
): Promise<void> {
  const isChanged = address
    ? eq(btapShortLinksLink.code, new URL(address).pathname.split("/").at(-1)!)
    : eq(btapShortLinksLink.subjectId, openDay.spaceId)
  await db.update(btapShortLinksLink).set(changes).where(isChanged)
}

async function start() {
  const { createSpace, getSpace, joinSpace } = await import("../src/spaces/spaces.functions")
  // An hour before any test, so everything here is older than what a test does.
  setTime(now.getTime() - hour)
  const site = await openSite()
  const ada = await signUp("Ada Lovelace", "ada@example.com")
  await ada.ask(() => createSpace({ data: { name: "Open day" } }))
  const answer = await ada.ask(() => getSpace())
  if (answer.state !== "in") {
    throw new Error("Ada isn’t in the space they started.")
  }
  const { id: spaceId } = answer.space
  const links = await linksOf(ada, spaceId)

  const join = async (browser: Browser, role: InvitedRole, name?: string) => {
    // Everyone joins a second after the one before, so they're always in the same order.
    setTime(Date.now() + 1000)
    await browser.fetch(links[role])
    const problem = await browser.ask(() => joinSpace({ data: { spaceId, name } }))
    if (problem) {
      throw new Error(problem)
    }
    // The link has done its work, so what they may do comes from their role.
    browser.forgetLinks()
  }
  const grace = await signUp("Grace Hopper", "grace@example.com")
  await join(grace, "writer")
  const alan = await signUp("Alan Turing", "alan@example.com")
  await join(alan, "commenter")
  const katherine = await signUp("Katherine Johnson", "katherine@example.com")
  await join(katherine, "viewer")
  const guest = new Browser()
  const { user } = await guest.post<{ user: { id: string; email: string } }>("/api/auth/sign-in/anonymous")
  await join(guest, "writer", "Dorothy Vaughan")
  const dorothy = new Person(guest, { ...user, name: "Dorothy Vaughan" })
  const noor = await signUp("Noor Khan", "noor@example.com")
  return { site, spaceId, links, people: { ada, grace, alan, katherine, dorothy, noor } }
}

/** What every test and story starts from, made once, since hashing everyone's password takes a while. */
let started: ReturnType<typeof start> | undefined

type People = Awaited<ReturnType<typeof start>>["people"]

/**
 * The space and its people. Ada started it, Grace writes in it, Alan only comments and Katherine only looks. Dorothy
 * writes in it as a guest, without an account. Noor has an account and isn't in it.
 */
export interface OpenDay extends People {
  site: Site
  spaceId: string
  links: Record<InvitedRole, string>
}

export const openDay = {} as OpenDay

/** Starts the site afresh, with everyone in the space and no pages. */
export async function startOpenDay(): Promise<OpenDay> {
  startClock()
  network.putTheCableBack()
  started ??= start()
  const { site, people, ...space } = await started
  setTime(now)
  const own = Object.fromEntries(Object.entries(people).map(([name, person]) => [name, person.again()]))
  return Object.assign(openDay, { ...space, ...own, site: await openSite(site) })
}

/** Has a new guest give their name and come in through a link. */
export async function joinAsGuest(link: string, name: string): Promise<Person> {
  const { joinSpace } = await import("../src/spaces/spaces.functions")
  const browser = new Browser()
  await browser.fetch(link)
  const { user } = await browser.post<{ user: { id: string; email: string } }>("/api/auth/sign-in/anonymous")
  await browser.ask(() => joinSpace({ data: { spaceId: openDay.spaceId, name } }))
  return new Person(browser, { ...user, name })
}

export interface PageRow {
  id?: string
  title?: string
  words?: string
  changedAt?: Date
  changedBy?: string | null
}

/** Puts a page in the space's lists. One with a sample page's id has that page's text too. */
export async function addPage({ id = crypto.randomUUID(), title = "", words = "", ...changed }: PageRow = {}) {
  const { spaceId, ada } = openDay
  const { changedAt = new Date(), changedBy = ada.id } = changed
  await db.insert(page).values({ id, orgId: spaceId, title, words, createdAt: changedAt, changedAt, changedBy })
  return id
}
