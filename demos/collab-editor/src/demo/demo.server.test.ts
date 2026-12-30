import {
  btapAttachmentsAttachment,
  btapAttachmentsFile,
  btapCommentsComment,
  btapCommentsThread,
  demoSeed,
  page,
  btapShortLinksLink,
  user
} from "@schema"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { Browser } from "../../test/browser"
import { clientOf } from "../../test/client"
import { minute, pass, startClock } from "../../test/clock"
import { openSite } from "../../test/site"
import { env } from "../../test/workers"
import { getSpace } from "../spaces/spaces.functions"
import { pageSubject } from "../subjects"
import { demoPassword } from "./demoPeople"

/** The server as it starts: it remembers nothing of the last one. */
async function startServer() {
  vi.resetModules()
  return import("./demo.server")
}

beforeEach(async () => {
  startClock()
  await openSite()
})

const signIn = async (email: string) => {
  const browser = new Browser()
  await browser.post("/api/auth/sign-in/email", { email, password: demoPassword })
  return browser
}

async function spaceOf(browser: Browser) {
  const answer = await browser.ask(() => getSpace())
  if (answer.state !== "in") {
    throw new Error("They’re in no space.")
  }
  return answer.space
}

/** How many of everything the sample space is made of there are. */
async function counts() {
  const tables = {
    user,
    page,
    commentThread: btapCommentsThread,
    comment: btapCommentsComment,
    attachment: btapAttachmentsAttachment,
    shortLink: btapShortLinksLink
  }
  const rows = await Promise.all(Object.entries(tables).map(async ([name, table]) => [name, await db.$count(table)]))
  return Object.fromEntries(rows) as Record<keyof typeof tables, number>
}

const whole = {
  user: 5,
  page: 6,
  commentThread: 11,
  comment: 18,
  attachment: 1,
  shortLink: 3
}

describe("the sample space", () => {
  it("has its people, pages and mentions, as Ada sees it after signing in", async () => {
    const { demoReady } = await startServer()
    await demoReady()

    const { name, viewer, people, pages, mentions } = await spaceOf(await signIn("ada@example.com"))
    expect(name).toBe("Open day")
    expect(viewer.role).toBe("owner")
    expect(people.map((person) => person.name)).toEqual([
      "Ada Lovelace",
      "Grace Hopper",
      "Alan Turing",
      "Katherine Johnson",
      "Dorothy Vaughan"
    ])
    expect(pages.map(({ title }) => title)).toEqual([
      "How we get through open day",
      "Running order",
      "Who’s bringing what",
      "What broke last year",
      "Questions we get asked",
      "The sign for the door"
    ])
    expect(pages[1]?.words.split("\n")[0]).toBe("Ten: doors open, with Grace at the front.")
    expect(mentions.map(({ text, isNew }) => [text, isNew])).toEqual([
      ["@Ada, can I cut this bit? You say it better further down.", true],
      ["@Ada, do I really get only one chair?", true],
      ["@Ada, can you check my sums before I chalk them up?", true]
    ])
  })

  it("has a file to download, reactions and resolved threads on the page about the day", async () => {
    const { demoReady } = await startServer()
    await demoReady()
    const grace = await signIn("grace@example.com")
    const { comments, attachments, reactions } = clientOf(grace)

    const { threads } = await comments.listThreads(pageSubject("open-day-plan"))
    expect(threads.filter(({ resolvedAt }) => resolvedAt === null)).toHaveLength(4)
    expect(threads.filter(({ resolvedAt }) => resolvedAt !== null)).toHaveLength(5)

    const [{ subjectId } = { subjectId: "" }] = await db.select().from(btapAttachmentsAttachment)
    const withFile = { subjectType: "comments.comment", subjectIds: [subjectId] } as const
    const { files } = await attachments.listFiles(withFile)
    const [manual] = files[subjectId] ?? []
    const downloaded = await grace.fetch(manual?.url ?? "")
    expect((await downloaded.text()).slice(0, 8)).toBe("%PDF-1.4")
    const listed = await reactions.listReactions(withFile)
    expect(listed.reactions[subjectId]).toMatchObject([{ emoji: "👍", count: 2 }])
  })

  it("is added once, however often the server starts", async () => {
    const first = await startServer()
    await Promise.all([first.demoReady(), first.demoReady()])
    expect(await counts()).toEqual(whole)

    const second = await startServer()
    await second.demoReady()

    expect(await counts()).toEqual(whole)
  })

  it("starts over when a server was cut off halfway", async () => {
    const first = await startServer()
    // It never hears back about the sample file, which it adds halfway through the comments.
    const { put } = env.STORAGE as { put(): Promise<unknown> }
    vi.spyOn(env.STORAGE as { put: typeof put }, "put").mockReturnValueOnce(new Promise(() => undefined))
    void first.demoReady()
    await vi.waitFor(async () => expect(await db.$count(btapAttachmentsFile)).toBe(1), { timeout: 20_000 })
    vi.setSystemTime(Date.now() + 2 * minute)

    const second = await startServer()
    await second.demoReady()

    expect(await counts()).toEqual(whole)
    expect((await spaceOf(await signIn("ada@example.com"))).pages).toHaveLength(6)
  })

  it("waits for another server that's adding it", async () => {
    await db.insert(demoSeed).values({ id: "space", startedAt: new Date() })
    const { demoReady } = await startServer()
    let isReady = false
    const ready = demoReady().then(() => {
      isReady = true
    })

    await pass(2000)
    expect(isReady).toBe(false)
    expect(await counts()).toMatchObject({ user: 0, page: 0 })

    await db.update(demoSeed).set({ finishedAt: new Date() }).where(eq(demoSeed.id, "space"))
    await pass(1000)
    await ready
    expect(await counts()).toMatchObject({ user: 0, page: 0 })
  })

  it("takes out what it added when something fails, and tries again on the next request", async () => {
    const { demoReady } = await startServer()
    const failed = vi.spyOn(console, "error").mockImplementation(() => undefined)
    // The file of the sample manual can't be kept.
    vi.spyOn(env.STORAGE as { put(): Promise<unknown> }, "put").mockRejectedValueOnce(new Error("R2 is down."))

    await expect(demoReady()).rejects.toThrow("couldn't be uploaded")
    expect(failed).toHaveBeenCalledWith("The sample space couldn’t be added", expect.any(Error))
    expect(await counts()).toMatchObject({ user: 0, page: 0, commentThread: 0, comment: 0, shortLink: 0 })

    await demoReady()
    expect(await counts()).toMatchObject({ page: 6, commentThread: 11, comment: 18 })
  })
})
