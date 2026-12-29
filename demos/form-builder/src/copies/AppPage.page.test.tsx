import { formResponse } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { addHours } from "date-fns"
import { expect, it } from "vite-plus/test"
import { db, desc, eq } from "void/db"
import {
  addApp,
  bring,
  loseApp,
  missedThings,
  missOne,
  missSomeOfAll,
  passUntil,
  pauseApp,
  manyComeIn,
  waitUntilPaused
} from "../../test/copies"
import { allow, click, follow, isShown, openPage, press, refuse, type, user, wordsIn } from "../../test/page"
import { everythingReceived, replyWith } from "../../test/receiver"
import { goTo, opening, sampleForm } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { app } from "../server/app.server"
import { closeForm, publishForm } from "../server/forms.server"
import { deleteAnswer } from "../server/responses.server"

startWithSamples()

interface Added {
  formId: string
  appId: string
}

/** Opens the page of an app that has nothing yet. */
const openNewApp = async ({ formId, appId }: Added) => openPage(`/forms/${formId}/copies/${appId}`, "Alex")

/** Opens the page with everything that went to an app. */
async function openApp({ formId, appId }: Added, options: { isPhone?: boolean } = {}) {
  await openPage(`/forms/${formId}/copies/${appId}`, "Alex", options)
  await screen.findByRole("complementary", { name: "Open copy" })
}

const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))
const openCopy = () => within(screen.getByRole("complementary", { name: "Open copy" }))

/** The copies in the list, by what they say. */
const copies = () =>
  within(screen.getByRole("heading", { name: /^Last 30 days$|arrived$|to go$/ }).closest("section")!)
    .getAllByRole("link")
    .map(wordsIn)

/** What happened to the open copy, the latest first. */
const tries = () => openCopy().getAllByRole("listitem").map(wordsIn)

it("opens what’s missing first, and sends it again", async () => {
  await openApp(await missOne())
  await openCopy().findByRole("heading", { name: "Café job board couldn’t save it" })
  expect(await isShown("3 arrived, 1 hasn’t")).toBe(true)
  expect(copies().map((words) => /^.+?(?=Answer)/.exec(words)?.[0])).toEqual([
    "Bear with one ear",
    "Desk lamp",
    "Red bicycle",
    "Kitchen radio"
  ])
  expect(openCopy().getByText(/^Ask whoever runs it to take a look\. We keep trying until Friday, /)).toBeTruthy()
  await waitFor(() => expect(tries()[0]).toMatch(/^Next try/))
  expect(
    tries()
      .slice(1)
      .every((words) => words.startsWith("It replied with an error"))
  ).toBe(true)

  await press(/^What we sent/)
  expect(openCopy().getByText(/"title": "Red bicycle"/)).toBeTruthy()
  await press(/^What we sent/)

  replyWith("nothing")
  await press("Send again")
  await openCopy().findByRole("heading", { name: "Café job board didn’t answer" })
  replyWith(200)
  await press("Send again")
  await openCopy().findByRole("heading", { name: /^It arrived on the \d+th try$/ })
  expect(await isShown("It arrived just now")).toBe(true)
  expect(await isShown("Just arrived")).toBe(true)
  expect(await isShown("4 arrived")).toBe(true)
  expect(tries()[0]).toMatch(/^It arrived/)
  // It stays open once the page has looked again, though it isn't missing anymore and another one came in.
  await bring("Umbrella")
  await screen.findByRole("link", { name: /^Umbrella/ }, { timeout: 12_000 })
  expect(openCopy().getByRole("heading", { name: "Red bicycle" })).toBeTruthy()

  await goTo(addHours(opening, 26))
  await follow(/^Kitchen radio/)
  await openCopy().findByRole("heading", { name: "Café job board got it" })
  await follow(/^Red bicycle/)
  await openCopy().findByRole("heading", { name: "Café job board has it now" })
})

it("says why something isn’t sent again", async () => {
  await openApp(await missOne())
  await openCopy().findByRole("heading", { name: "Café job board couldn’t save it" })
  refuse("/api/apps/webhooks", "Not now.")
  await press("Send again")
  expect(await isShown("The server answered 500.")).toBe(true)
  allow()
})

it("turns a paused app on, and shows how what’s missing gets there", async () => {
  await openApp(await pauseApp())
  expect(await isShown(/^Paused, because nothing has arrived since /)).toBe(true)
  expect(await isShown("Turn it on when the app works again. We’ll send the 6 that are missing.")).toBe(true)
  await screen.findByRole("heading", { name: "6 haven’t arrived" })
  expect(copies()).toHaveLength(6)
  expect(screen.queryByRole("button", { name: "Send again" })).toBeNull()
  await follow(/^Red bicycle/)
  await openCopy().findByText("Ask whoever runs it to take a look, then turn it on.")

  // The app takes two, and then it needs a while.
  let taken = 0
  const { promise: later, resolve: goOn } = Promise.withResolvers<void>()
  replyWith(async () => {
    taken += 1
    if (taken > 2) {
      await later
    }
    return 200
  })
  await press("Turn it on")
  await screen.findByText("It’s on again")
  const [first] = copies()
  expect(first).toBeTruthy()
  goOn()
  await workDone()
  await goTo(addHours(new Date(), 1))
  await screen.findByText("Everything that was missing arrived.", {}, { timeout: 12_000 })
  await screen.findByRole("heading", { name: "Everything arrived" })
  expect(copies().every((words) => words.includes("Arrived at"))).toBe(true)
  await press("Show all 7")
  await screen.findByRole("heading", { name: "Last 30 days" })
  expect(copies()).toHaveLength(missedThings.length + 1)
})

it("knows that what was missing arrived, however much came in after it", async () => {
  await openApp(await pauseApp())
  await screen.findByRole("heading", { name: "6 haven’t arrived" })
  replyWith(200)
  await press("Turn it on")
  await screen.findByText("It’s on again")
  await goTo(addHours(new Date(), 1))
  await manyComeIn(101)
  await goTo(addHours(new Date(), 1))
  // They're not among the newest copies anymore.
  await screen.findByRole("button", { name: "Show all 100+" }, { timeout: 12_000 })
  await screen.findByText("Everything that was missing arrived.")
  expect(copies()).toHaveLength(6)
  expect(copies().every((words) => words.endsWith("Arrived"))).toBe(true)
})

it("doesn’t say that everything arrived while something waits that wasn’t read yet", async () => {
  const added = await addApp()
  replyWith(500)
  await manyComeIn(105)
  await waitUntilPaused(added.appId)
  await openApp(added)
  expect(await isShown("Turn it on when the app works again. We’ll send the 105 that are missing.")).toBe(true)
  await screen.findByRole("heading", { name: "105 haven’t arrived" })
  const read = new Set([...document.querySelectorAll(".copy-row strong")].map(({ textContent }) => textContent))
  expect(read.size).toBe(100)

  // The app takes those, but not the 5 that the page doesn't have yet.
  replyWith(({ body }) => (read.has(JSON.parse(body).data.response.title) ? 200 : 500))
  await press("Turn it on")
  await screen.findByText("It’s on again")
  await passUntil(addHours(new Date(), 36))
  await screen.findByRole("heading", { name: "5 to go" }, { timeout: 12_000 })
  expect(await isShown("We’re sending the 5 that were missing.")).toBe(true)
  expect(copies()).toHaveLength(105)
})

it("doesn’t say that copies haven’t arrived while they’re only on their way", async () => {
  const added = await addApp()
  const destinationId = added.appId
  await app.api.webhooks.update({ destinationId, status: "paused" })
  await manyComeIn(105)
  // The app takes its time, so none of them has an answer yet.
  let answer = () => undefined as void
  const answered = new Promise<number>((resolve) => {
    answer = () => resolve(200)
  })
  replyWith(() => answered)
  await app.api.webhooks.update({ destinationId, status: "enabled" })
  await openApp(added)
  await screen.findByRole("heading", { name: "Last 30 days" })
  expect(copies()).toHaveLength(100)
  expect(screen.queryByText(/ha(s|ve)n’t/)).toBeNull()
  await press("Settings")
  await press("Remove")
  await screen.findByText("It stops getting answers. Everything it already has stays there.")

  answer()
  await workDone()
  await goTo(addHours(new Date(), 1))
  expect((await app.api.webhooks.get({ destinationId })).destination.pendingCount).toBe(0)
})

it("only says that an answer is deleted once it is", async () => {
  const added = await addApp()
  await bring("Kitchen radio")
  await goTo(addHours(opening, 1))
  replyWith(500)
  await bring("Red bicycle")
  await openApp(added)
  await screen.findByRole("link", { name: /^Red bicycle/ })
  const { orgId } = await sampleForm("whats-broken")
  const [latest] = await db
    .select({ id: formResponse.id })
    .from(formResponse)
    .where(eq(formResponse.formId, added.formId))
    .orderBy(desc(formResponse.number))
    .limit(1)

  replyWith(200)
  await deleteAnswer({ userId: "alex", orgId, roles: ["owner"] }, added.formId, latest!.id)
  await workDone()
  await screen.findByRole("link", { name: /^An answer ?Deleted/ }, { timeout: 12_000 })
  expect(copies().map((words) => /^.+?(?=Answer|Deleted)/.exec(words)?.[0])).toEqual(["An answer", "Kitchen radio"])
  // The app hears of it, but never gets what still waited.
  const { type: last, data } = JSON.parse(everythingReceived().at(-1)!.body)
  expect([last, data]).toEqual(["response.deleted", { form: { id: added.formId }, response: { id: latest!.id } }])
  await goTo(addHours(opening, 2))
  expect(JSON.parse(everythingReceived().at(-1)!.body).type).toBe("response.deleted")
})

it("says that an app isn’t there anymore", async () => {
  const added = await loseApp()
  await bring("Umbrella")
  await openApp(added)
  await screen.findByText("Turned off, because the app said it isn’t there anymore")
  expect(await isShown("Turn it on when the app works again. It won’t get answers that come in before that.")).toBe(
    true
  )
  await screen.findByRole("heading", { name: "1 hasn’t arrived" })

  replyWith(200)
  const before = everythingReceived().length
  await press("Turn it on")
  await waitFor(() => expect(screen.queryByText(/^Turned off/)).toBeNull())
  await bring("Garden shears")
  const titles = everythingReceived()
    .slice(before)
    .map(({ body }) => JSON.parse(body).data.response.title)
  expect(titles).toEqual(["Garden shears"])
})

it("changes where an app is and what it hears of", async () => {
  const added = await addApp()
  await openNewApp(added)
  await press("Settings")
  const settings = await dialog("Café job board settings")
  await type("Name", "Repair board")
  for (const box of settings.getAllByRole("checkbox", { checked: true })) {
    await click(box)
  }
  await press("Save")
  expect(await settings.findByText("Choose at least one.")).toBeTruthy()
  await click(settings.getByRole("checkbox", { name: "The form is published" }))
  await click(settings.getByRole("checkbox", { name: "The form is closed" }))
  await type("Address", "https://jobs.harborrepair.example/moved")
  await press("Save")
  expect(await isShown("Changes saved")).toBe(true)
  await screen.findByRole("heading", { name: "Repair board" })

  const { orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  await bring("Record player")
  expect(everythingReceived()).toHaveLength(0)
  await publishForm(owner, added.formId)
  await closeForm(owner, added.formId, "We’re full.")
  await workDone()
  expect(everythingReceived().map(({ url }) => url)).toEqual([
    "https://jobs.harborrepair.example/moved",
    "https://jobs.harborrepair.example/moved"
  ])
  await screen.findByRole("link", { name: /Closed/ }, { timeout: 12_000 })
  expect(copies()).toHaveLength(2)
})

it("makes a new secret, which is only shown once", async () => {
  const added = await addApp()
  await openNewApp(added)
  await press("Settings")
  await press("Make a new one")
  await dialog("Make a new secret?")
  await press("Cancel")
  await press("Make a new one")
  await press("Make a new secret")
  const step = await dialog("One more step")
  const secret = step.getByText(/^whsec_/).textContent
  expect(secret).not.toBe(added.secret)
  await press("Send a test")
  const works = await dialog("It works")
  expect(works.getByText(secret)).toBeTruthy()
  await press("Finish")
  // The old one still works for a day.
  expect(everythingReceived()[0]!.headers["Webhook-Signature"]!.split(" ")).toHaveLength(2)
})

it("removes an app, and says what that loses", async () => {
  const added = await missOne()
  await openApp(added)
  await openCopy().findByRole("heading", { name: "Café job board couldn’t save it" })
  await press("Settings")
  await press("Remove")
  await screen.findByText(
    "It stops getting answers, and No. 40 won’t be sent again. Everything it already has stays there."
  )
  await click((await screen.findAllByRole("button", { name: "Cancel" })).at(-1)!)
  await press("Remove")
  await press("Remove it")
  expect(await isShown("Café job board is removed")).toBe(true)
  await press(/^Add an app/)
  await expect(app.api.webhooks.get({ destinationId: added.appId })).rejects.toThrow("There's no such destination.")
})

it("says which form each answer of an app for all forms is from", async () => {
  await openApp(await missSomeOfAll())
  await screen.findByRole("link", { name: /^Red bicycle ?Answer \d+ in “What’s broken\?”/ })
  await screen.findByRole("link", { name: /^Lotte Visser ?Answer \d+ in “Tell me about the next one”/ })
  expect(await isShown("All forms")).toBe(true)
  await press("Settings")
  expect(await screen.findByRole("checkbox", { name: "A form is deleted", checked: false })).toBeTruthy()
  await click(screen.getByRole("checkbox", { name: "A form is deleted" }))
  await press("Save")
  expect(await isShown("Changes saved")).toBe(true)

  await press("Settings")
  expect(await screen.findByRole("checkbox", { name: "A form is deleted", checked: true })).toBeTruthy()
  await press("Remove")
  await screen.findByText(
    "It stops getting answers to all your forms, and the 2 that are missing won’t be sent again. Everything it already has stays there."
  )
})

it("shows one copy at a time on a phone", async () => {
  await openApp(await missOne(), { isPhone: true })
  await follow(/^Red bicycle/)
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Red bicycle"))
  expect(openCopy().getByText(/^Ask whoever runs it to take a look, then send it again\. /)).toBeTruthy()
  await openCopy().findByRole("heading", { name: /^\d+ tries so far$/ })
  await press("All copies for Café job board")
  await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Red bicycle/))
  await press("Send a test")
  expect(await isShown("Our test arrived in 0.2 seconds")).toBe(true)
})

it("has nothing to show for a new app", async () => {
  await openNewApp(await addApp())
  await screen.findByText("Nothing yet. The next copy shows here.")
  await press("Send a test")
  await screen.findByRole("heading", { name: "Our test" })
  expect(openCopy().getByText("Test")).toBeTruthy()
})

it("reads more copies than fit on a page", async () => {
  const added = await addApp()
  await manyComeIn(101)
  await goTo(addHours(opening, 1))
  await openApp(added)
  await waitFor(() => expect(copies()).toHaveLength(100))
  expect(await isShown("100+ arrived")).toBe(true)
  await press("Show more")
  await waitFor(() => expect(copies()).toHaveLength(101))
  await waitFor(() => expect(copies().every((words) => words.startsWith("Thing "))).toBe(true))
})

it("opens the copy that a link asks for, however old it is", async () => {
  const { formId, appId } = await addApp()
  const other = await addApp({ description: "Archive" })
  await manyComeIn(101)
  await goTo(addHours(opening, 1))
  /** Opens the page at the first copy that an app got, which isn't among the newest. */
  async function openFirstOf(destinationId: string, options: { isPhone?: boolean } = {}) {
    const page = await app.api.webhooks.listDeliveries({ destinationId, direction: "asc", limit: 1 })
    await openPage(`/forms/${formId}/copies/${appId}?copy=${page.deliveries[0]?.id}`, "Alex", options)
    await screen.findByRole("complementary", { name: "Open copy" })
    await openCopy().findByRole("heading", { name: /^Thing \d+$/ })
  }
  const isListed = () => document.querySelector(".copy-row[aria-current=true]") !== null

  await openFirstOf(appId)
  expect(copies()).toHaveLength(100)
  expect(isListed()).toBe(false)
  // One of another app isn't shown as if it went here.
  await openFirstOf(other.appId)
  expect(isListed()).toBe(true)

  await openFirstOf(appId, { isPhone: true })
  await press("All copies for Café job board")
  await waitFor(() => expect(document.activeElement?.id).toBe("main"))
})

it("tries again when the copies didn’t load", async () => {
  const { formId, appId } = await missOne()
  await openPage(`/forms/${formId}/copies/${appId}`, "Alex", {
    answerFirst: (request) =>
      request.url.includes("deliveries") ? Response.json({ message: "Later" }, { status: 500 }) : undefined
  })
  expect(await isShown("These copies didn’t load.")).toBe(true)
  allow()
  await press("Try again")
  await waitFor(() => expect(copies()).toHaveLength(4))
})

it("says how often a copy was tried, also when the tries didn’t load", async () => {
  const { formId, appId } = await missOne()
  await openPage(`/forms/${formId}/copies/${appId}`, "Alex", {
    answerFirst: (request) =>
      request.url.includes("/attempts") ? Response.json({ message: "Later" }, { status: 500 }) : undefined
  })
  await screen.findByText("Its tries didn’t load.")
  expect(openCopy().getByText(/^\d+ tries so far$/)).toBeTruthy()
  expect(tries()).toHaveLength(1)
  allow()
  await press("Try again")
  await waitFor(() => expect(openCopy().queryByText("Its tries didn’t load.")).toBeNull())
  expect(tries().length).toBeGreaterThan(1)
})

it("says so when there’s no such app", async () => {
  const { id } = await sampleForm("whats-broken")
  const router = await openNewApp({ formId: id, appId: "none" })
  await user.keyboard("{Tab}")
  expect(router.state.matches.at(-1)?.status).not.toBe("pending")
  expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
})
