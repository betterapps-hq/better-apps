import { verifyWebhook } from "@better-apps/webhooks/verify"
import { screen, waitFor, within } from "@testing-library/react"
import { addHours } from "date-fns"
import { expect, it } from "vite-plus/test"
import { addApp, askForNews, bring, jobBoard, loseApp, missOne, missSomeOfAll } from "../../test/copies"
import { allow, click, follow, goOffline, isShown, openPage, press, type, user, valueOf } from "../../test/page"
import { everythingReceived, replyWith } from "../../test/receiver"
import { goTo, opening, sampleForm, type Person } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { app } from "../server/app.server"
import { deleteForm } from "../server/forms.server"

startWithSamples()

/** Opens the page that says where the answers to a form go. */
async function openCopies(slug: Parameters<typeof sampleForm>[0] = "whats-broken", who: Person = "Alex") {
  const { id } = await sampleForm(slug)
  await openPage(`/forms/${id}/copies`, who)
  return id
}

const dialog = async (name: string) => within(await screen.findByRole("dialog", { name }))

/** Fills in where the café's job board is, and adds it. */
async function addJobBoard() {
  await press(/^Add an app/)
  await type("Address", jobBoard.url)
  await type("Name", jobBoard.description)
  await press("Add the app")
  return dialog("One more step")
}

it("adds an app, tests it, and sends it every answer from then on", async () => {
  await openCopies()
  await screen.findByRole("heading", { name: "The latest answer" })
  expect(await isShown("Only your team has it.")).toBe(true)
  await press(/^Add an app/)
  const adding = await dialog("Send answers to another app")
  await press("Add the app")
  expect(await adding.findByText("Enter the address the other app gives you.")).toBeTruthy()
  expect(await adding.findByText("Give the app a name your team knows.")).toBeTruthy()
  await type("Address", "not an address")
  await press("Add the app")
  expect(await adding.findByText(/^Enter a full address, such as /)).toBeTruthy()
  await type("Address", "jobs.harborrepair.example/new-item")
  await type("Name", "Café job board")
  const boxes = adding.getAllByRole("checkbox", { checked: true })
  expect(boxes).toHaveLength(3)
  for (const box of boxes) {
    await click(box)
  }
  await press("Add the app")
  expect(await adding.findByText("Choose at least one.")).toBeTruthy()
  await click(adding.getByRole("checkbox", { name: "An answer comes in" }))
  await press("Add the app")

  const step = await dialog("One more step")
  const secret = step.getByText(/^whsec_/).textContent
  await press("Copy the secret")
  expect(await isShown("Secret copied")).toBe(true)
  await press("Send a test")
  const works = await dialog("It works")
  expect(works.getByRole("status").textContent).toBe("Our test arrived in 0.2 seconds.")
  await press("Finish")
  await screen.findByRole("link", { name: /^Café job board/ })

  await bring("Record player")
  const { headers, body, url } = everythingReceived().at(-1)!
  expect(url).toBe("https://jobs.harborrepair.example/new-item")
  const event = await verifyWebhook(new Request(url, { method: "POST", headers, body }), secret)
  expect(event).toMatchObject({ type: "response.created", data: { form: { name: "What’s broken?" } } })
  expect(event.data).toHaveProperty("response.answers.0", { label: "What are you bringing?", value: "Record player" })
  expect(event.data).not.toHaveProperty("orgId")
})

it("helps to put an address right that a test didn’t get to", async () => {
  await openCopies()
  replyWith(({ url }) => (url.endsWith("/new") ? 404 : 401))
  await press(/^Add an app/)
  await type("Address", "https://jobs.harborrepair.example/new")
  await type("Name", jobBoard.description)
  await press("Add the app")
  await dialog("One more step")
  await press("Send a test")
  const failed = await dialog("Our test didn’t arrive")
  expect(failed.getByText("There’s no page at the address you gave us. Is the end of it right?")).toBeTruthy()
  expect(failed.getByRole("alert").textContent).toBe("Café job board says: page not found")
  expect(valueOf("Address")).toBe("https://jobs.harborrepair.example/new")
  expect(failed.queryByText(/^whsec_/)).toBeNull()

  // The page is there, but the app doesn't have the secret.
  await type("Address", jobBoard.url)
  await press("Save and test again")
  expect(await failed.findByText("It didn’t let our test in. Does it have the secret yet?")).toBeTruthy()
  expect(failed.getByText(/^whsec_/)).toBeTruthy()

  replyWith(200)
  await press("Save and test again")
  await dialog("It works")
  await press("Finish")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})

it("leaves a test for later", async () => {
  await openCopies()
  replyWith("nothing")
  const step = await addJobBoard()
  await click(step.getByRole("button", { name: "Finish without a test" }))
  await follow(/^Café job board/)
  await press("Send a test")
  expect(await isShown("Our test didn’t arrive. Open it to see why.")).toBe(true)
  expect(await isShown("Didn’t arrive")).toBe(true)
  await screen.findByRole("heading", { name: "Café job board didn’t answer" })
})

it("says why an app isn’t added or tested", async () => {
  await openCopies()
  await press(/^Add an app/)
  await type("Address", "https://alex:secret@printer.example/answers")
  await type("Name", "Printer")
  await press("Add the app")
  const adding = await dialog("Send answers to another app")
  expect((await adding.findByRole("alert")).textContent).toMatch(/address/i)
  await type("Address", jobBoard.url)
  goOffline()
  await press("Add the app")
  await waitFor(() => expect(adding.getByRole("alert").textContent).toMatch(/connection|reach/i))
  allow()
  await press("Add the app")
  const step = await dialog("One more step")
  goOffline()
  await press("Send a test")
  expect(await step.findByRole("alert")).toBeTruthy()
})

it("sends answers to a queue at Cloudflare", async () => {
  await openCopies()
  await press(/^Add an app/)
  const adding = await dialog("Send answers to another app")
  await click(adding.getByRole("button", { name: "Cloudflare queue" }))
  await type("Name", "Repair calendar")
  await press("Add the app")
  expect(await adding.findByText("Copy the account ID from Cloudflare.")).toBeTruthy()
  expect(adding.getByText("Copy the queue ID from Cloudflare.")).toBeTruthy()
  expect(adding.getByText("Copy the API token from Cloudflare.")).toBeTruthy()
  await type("Account ID", "a".repeat(32))
  await type("Queue ID", "b".repeat(32))
  await type("API token", "a-token-for-a-test-of-this-page-only-1234")
  await press("Add the app")
  const step = await dialog("One more step")
  expect(step.queryByText(/^whsec_/)).toBeNull()
  replyWith(403)
  await press("Send a test")
  const failed = await dialog("Our test didn’t arrive")
  expect(failed.getByRole("alert").textContent).toBe("Cloudflare says: not allowed")
  replyWith(200)
  await type("API token", "another-token-for-a-test-of-this-page-1234")
  await press("Save and test again")
  await dialog("It works")
  await press("Finish")

  await follow(/^Repair calendar/)
  await press("Settings")
  await dialog("Repair calendar settings")
  expect(valueOf("Account ID")).toBe("a".repeat(32))
  expect(valueOf("API token")).toBe("")
  await type("Name", "Calendar")
  await press("Save")
  expect(await isShown("Changes saved")).toBe(true)
  await bring("Record player")
  // A queue gets at most one call each second, so this waits for the next run.
  await goTo(addHours(opening, 1))
  const { url, headers, body } = everythingReceived().at(-1)!
  expect(url).toContain(`/queues/${"b".repeat(32)}/`)
  expect(headers).toMatchObject({ authorization: "Bearer another-token-for-a-test-of-this-page-1234" })
  expect(body).toContain("Record player")
})

it("says which copies of the latest answer are missing", async () => {
  await addApp()
  await addApp({ url: "https://calendar.example/repairs", description: "" })
  replyWith(({ url }) => (url === jobBoard.url ? 500 : 200))
  await goTo(addHours(opening, 1))
  await bring("Record player")
  await openCopies()
  expect(await isShown("Café job board doesn’t have it yet.")).toBe(true)
  await screen.findByRole("link", { name: /^Café job board.*1 hasn’t arrived/ })
  // One without a name is called by where it is.
  await screen.findByRole("link", { name: /^calendar\.example/ })
  await screen.findByRole("link", { name: "Copies 1 hasn’t arrived" })

  replyWith(200)
  await goTo(addHours(opening, 2))
  expect(await screen.findByText(/^All its copies arrived at \d/, {}, { timeout: 12_000 })).toBeTruthy()
  expect(screen.queryByText("1 hasn’t arrived")).toBeNull()
})

it("shows on the other pages that something is missing", async () => {
  const { formId } = await missOne()
  await openPage("/", "Alex")
  expect(await isShown("1 copy hasn’t arrived")).toBe(true)
  await follow("What’s broken?")
  const late = await screen.findByRole("link", { name: /^Red bicycle.*Copy hasn’t arrived/ })
  expect(await isShown("Café job board got it")).toBe(true)
  await click(late)
  expect(await isShown("Café job board doesn’t have it yet")).toBe(true)

  // Whoever doesn't manage apps doesn't hear of them.
  await openPage(`/forms/${formId}/answers`, "Theo")
  await screen.findAllByRole("link", { name: /^Red bicycle/ })
  expect(screen.queryByText(/hasn’t arrived/)).toBeNull()
  expect(screen.queryByRole("link", { name: /^Copies/ })).toBeNull()
})

it("says on the list of forms that an app gets nothing anymore", async () => {
  await loseApp()
  await openPage("/", "Alex")
  expect(await isShown("Copies to Café job board have stopped")).toBe(true)
})

it("only lets owners and admins open the page", async () => {
  const id = await openCopies("whats-broken", "Theo")
  await waitFor(() => expect(window.location.pathname).not.toBe(`/forms/${id}/copies`))
  expect(screen.queryByRole("button", { name: /^Add an app/ })).toBeNull()
})

it("has a place for the first answer, and for the first app", async () => {
  await openCopies("borrow-a-tool")
  await screen.findByRole("heading", { name: "No answers yet" })
  await press(/^Add an app/)
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})

it("shows an app of all forms with each of them, and those of one form only there", async () => {
  await addApp({ metadata: { form: "all" }, description: "Archive" })
  await addApp({}, "volunteer")
  await openCopies()
  await screen.findByRole("link", { name: /^Archive/ })
  expect(screen.queryByRole("link", { name: /^Café job board/ })).toBeNull()
  await bring("Record player")
  expect(everythingReceived()).toHaveLength(1)
})

it("adds an app for all forms, which also hears of one that’s deleted", async () => {
  await openCopies()
  await press(/^Add an app/)
  const adding = await dialog("Send answers to another app")
  const which = within(adding.getByRole("group", { name: "Which forms" }))
  const isPicked = (name: string) => which.getByRole("button", { name }).getAttribute("aria-pressed") === "true"
  expect([isPicked("Only this form"), isPicked("All forms")]).toEqual([true, false])
  expect(adding.getByRole("checkbox", { name: "The form is closed" })).toBeTruthy()
  expect(adding.queryByRole("checkbox", { name: "A form is deleted" })).toBeNull()

  await click(which.getByRole("button", { name: "All forms" }))
  expect([isPicked("Only this form"), isPicked("All forms")]).toEqual([false, true])
  expect(adding.getByRole("checkbox", { name: "A form is closed" })).toBeTruthy()
  await click(adding.getByRole("checkbox", { name: "A form is deleted" }))
  await type("Address", jobBoard.url)
  await type("Name", "Repair archive")
  await press("Add the app")
  await dialog("One more step")
  await press("Finish without a test")
  await screen.findByRole("link", { name: /^Repair archive.*All forms$/ })

  // It's with every form, and gets what happens to each.
  await openCopies("news")
  await screen.findByRole("link", { name: /^Repair archive.*All forms$/ })
  await askForNews("Lotte Visser")
  await bring("Record player")
  const { id, orgId } = await sampleForm("news")
  await deleteForm({ userId: "alex", orgId, roles: ["owner"] }, id)
  await workDone()
  expect(everythingReceived().map(({ body }) => JSON.parse(body))).toMatchObject([
    { type: "response.created", data: { form: { name: "Tell me about the next one" } } },
    { type: "response.created", data: { form: { name: "What’s broken?" } } },
    { type: "form.deleted" }
  ])
  // Nothing of a form or its answers is kept once it's deleted, only that it is.
  expect(JSON.parse(everythingReceived().at(-1)!.body).data).toEqual({ form: { id } })
  await openCopies()
  await follow(/^Repair archive/)
  await screen.findByRole("link", { name: /^A form ?Deleted/ })
  await screen.findByRole("link", { name: /^Record player/ })
  expect(screen.queryByRole("link", { name: /^Lotte Visser/ })).toBeNull()
})

it("only adds what can be chosen for one form", async () => {
  const formId = await openCopies()
  await press(/^Add an app/)
  const adding = await dialog("Send answers to another app")
  await click(adding.getByRole("button", { name: "All forms" }))
  await click(adding.getByRole("checkbox", { name: "A form is deleted" }))
  await click(adding.getByRole("button", { name: "Only this form" }))
  for (const box of adding.getAllByRole("checkbox", { checked: true })) {
    await click(box)
  }
  await type("Address", jobBoard.url)
  await type("Name", jobBoard.description)
  await press("Add the app")
  expect(await adding.findByText("Choose at least one.")).toBeTruthy()
  await click(adding.getByRole("checkbox", { name: "The form is closed" }))
  await press("Add the app")
  await dialog("One more step")
  const { orgId } = await sampleForm("whats-broken")
  const { destinations } = await app.api.webhooks.list({ orgId })
  expect(destinations).toMatchObject([{ events: ["form.closed"], metadata: { form: formId } }])
})

it("counts what an app for all forms misses with the form it’s from", async () => {
  await missSomeOfAll()
  await openCopies()
  await screen.findByRole("link", { name: /^Repair archive.*All forms.*1 hasn’t arrived/ })
  await openCopies("volunteer")
  const row = await screen.findByRole("link", { name: /^Repair archive/ })
  expect(row.textContent).not.toMatch(/arrived/)
})

it("reads more apps than fit on a page", async () => {
  for (let number = 1; number <= 51; number++) {
    await addApp({ description: `App ${number}`, url: `https://app-${number}.example/` })
  }
  await openCopies()
  await waitFor(() => expect(screen.getAllByRole("link", { name: /^App / })).toHaveLength(50))
  await press("Show more apps")
  await waitFor(() => expect(screen.getAllByRole("link", { name: /^App / })).toHaveLength(51))
})

it("tries again when the apps didn’t load", async () => {
  const { formId } = await addApp()
  await openPage(`/forms/${formId}/copies`, "Alex", {
    answerFirst: (request) =>
      request.url.includes("/api/apps/webhooks") ? Response.json({ message: "Later" }, { status: 500 }) : undefined
  })
  expect(await isShown("Your apps didn’t load.")).toBe(true)
  allow()
  await press("Try again")
  await screen.findByRole("link", { name: /^Café job board/ })
})

it("keeps nothing for a form that’s gone", async () => {
  const { formId, appId } = await addApp()
  const { orgId } = await sampleForm("whats-broken")
  await deleteForm({ userId: "alex", orgId, roles: ["owner"] }, formId)
  await workDone()
  await expect(app.api.webhooks.get({ destinationId: appId })).rejects.toThrow("There's no such destination.")
})
