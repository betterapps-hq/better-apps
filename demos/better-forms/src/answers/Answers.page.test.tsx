import { form, formAnswer, formResponse, formVersion } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { and, db, desc, eq } from "void/db"
import { answer } from "../../test/answer"
import { pdf, photo } from "../../test/files"
import { click, follow, openAgain, openPage, pickFrom, press, isShown, user, wentTo } from "../../test/page"
import { goTo, opening, sampleForm, type Person } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { newOption } from "../questions/question"
import { app } from "../server/app.server"
import { addDraft } from "../server/files.server"

startWithSamples()

async function read(
  slug: Parameters<typeof sampleForm>[0],
  { who = "Alex", isPhone = false, search = "" }: { who?: Person; isPhone?: boolean; search?: string } = {}
) {
  const { id } = await sampleForm(slug)
  const router = await openPage(`/forms/${id}/answers${search}`, who, { isPhone })
  return { id, router }
}

const openTicket = () => within(screen.getByRole("complementary", { name: "Open answer" }))
const rows = () => screen.getAllByRole("row").slice(1)

/** The column heads of the table, without what's only read out. */
const columns = () => screen.getAllByRole("columnheader").map((head) => head.textContent.trim())

it("lists answers by day, with the newest one open", async () => {
  await read("whats-broken")
  await screen.findByRole("heading", { name: "38 answers" })
  expect(await isShown("Today, January 12")).toBe(true)
  await openTicket().findByRole("article", { name: "Answer 38" })
  expect(openTicket().getByRole("button", { name: "Newer answer" }).getAttribute("aria-disabled")).toBe("true")
  await press("Older answer")
  await openTicket().findByRole("article", { name: "Answer 37" })
  await press("Newer answer")
  await openTicket().findByRole("article", { name: "Answer 38" })
  await follow(/^Red bicycle/)
  await openTicket().findByRole("heading", { name: "Mei Tanaka" })
})

it("shows what a changed answer was before", async () => {
  await read("whats-broken")
  const [changed] = await screen.findAllByRole("link", { name: /Changed/ })
  await click(changed!)
  expect(await openTicket().findByText(/^Before /)).toBeTruthy()
})

it("finds answers by their words", async () => {
  const { router } = await read("whats-broken")
  await user.type(screen.getByRole("searchbox", { name: "Search answers" }), "lamp")
  await screen.findByRole("heading", { name: /^\d+ of 38 answers$/ })
  expect(router.state.location.search).toMatchObject({ search: "lamp" })
  await user.type(screen.getByRole("searchbox", { name: "Search answers" }), "post")
  expect(await isShown("No answer has “lamppost” in it.")).toBe(true)
  await press("Clear the search")
  await screen.findByRole("heading", { name: "38 answers" })
})

it("shows answers in a table, with the columns someone wants", async () => {
  await read("whats-broken")
  await press("Table")
  await waitFor(() => expect(rows().length).toBeGreaterThan(30))
  expect(columns()).toHaveLength(8)
  await press("Columns")
  await click(await screen.findByRole("menuitemcheckbox", { name: "Came from" }))
  await click(await screen.findByRole("menuitemcheckbox", { name: "Your email" }))
  await user.keyboard("{Escape}")
  await waitFor(() => expect(columns()).toContain("Your email"))
  expect(columns()).not.toContain("Came from")
  await follow("Open “Red bicycle”")
  await openTicket().findByRole("heading", { name: "Mei Tanaka" })
})

it("opens the view someone had last", async () => {
  const { id } = await read("whats-broken")
  await press("Charts")
  await screen.findByRole("heading", { name: "Answers each day" })
  await openAgain(`/forms/${id}/questions`)
  await follow(/^Answers/)
  expect(await screen.findByRole("heading", { name: "Answers each day" })).toBeTruthy()
})

it("draws what the answers come to", async () => {
  await read("whats-broken", { search: "?view=charts" })
  const chart = async (name: string) => within((await screen.findByRole("heading", { name })).closest("section")!)
  await (await chart("How much do you love it?")).findByText(/^\d\.\d$/)
  await (await chart("What kind of thing is it?")).findByText("Kitchen")
  await (await chart("Tell me about the next repair day")).findByText(/of 38 said yes$/)
  await (await chart("Where they came from")).findByText("The address itself")
  await screen.findByRole("heading", { name: /photos$/ })
  const [photo] = screen.getAllByRole("img", { name: /^From answer / })
  await click(photo!)
  await waitFor(() => expect(openTicket().getByRole("article")).toBeTruthy())
})

it("deletes an answer with everything in it", async () => {
  const { id } = await read("whats-broken")
  await openTicket().findByRole("article", { name: "Answer 38" })
  await press("Delete")
  await press("Keep it")
  await press("Delete")
  expect(await isShown(/^You can’t get “.+” and its photo back\.$/)).toBe(true)
  await press("Delete the answer")
  expect(await isShown(/ is deleted$/)).toBe(true)
  await screen.findByRole("heading", { name: "37 answers" })
  await openTicket().findByRole("article", { name: "Answer 37" })
  const left = await db.select().from(formResponse).where(eq(formResponse.formId, id))
  expect(left).toHaveLength(37)
})

it("doesn’t let members delete answers", async () => {
  await read("whats-broken", { who: "Theo" })
  await openTicket().findByRole("article", { name: "Answer 38" })
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
})

it("reads more answers than fit on a page", async () => {
  const { id, versionId } = await sampleForm("volunteer")
  const early = opening.getTime() - 90 * 24 * 3_600_000
  const made = Array.from({ length: 60 }, (_, at) => ({
    id: crypto.randomUUID(),
    formId: id,
    versionId: versionId!,
    number: 1000 + at,
    createdAt: new Date(early + at * 60_000)
  }))
  for (const response of made) {
    const name = `Person ${response.number}`
    await db.insert(formResponse).values(response)
    await db
      .insert(formAnswer)
      .values({ formId: id, responseId: response.id, questionId: "q_name", position: 0, value: name, words: name })
  }
  await openPage(`/forms/${id}/answers?view=table`, "Alex")
  await waitFor(() => expect(rows()).toHaveLength(50))
  await press(/^Show \d+ more$/)
  await waitFor(() => expect(rows().length).toBeGreaterThan(60))
})

it("shows new answers by themselves", async () => {
  const { id } = await read("volunteer")
  await screen.findByRole("heading", { name: / answers$/ })
  const before = Number.parseInt(screen.getByRole("heading", { level: 1 }).textContent, 10)
  const [newest] = await db.select().from(formResponse).where(eq(formResponse.formId, id)).limit(1)
  await db.insert(formResponse).values({ ...newest!, id: crypto.randomUUID(), number: 999, createdAt: new Date() })
  await goTo(new Date(opening.getTime() + 60_000))
  expect(await screen.findByRole("heading", { name: `${before + 1} answers` }, { timeout: 12_000 })).toBeTruthy()
})

it("gives the answer the list’s place on a phone", async () => {
  await read("whats-broken", { isPhone: true })
  await press("Search answers")
  await follow(/^Red bicycle/)
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Mei Tanaka"))
  await pickFrom("More for this answer", "Delete the answer")
  await press("Keep it")
  await press("All answers")
  await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Red bicycle/))
})

it("says what brings the first answer", async () => {
  await read("borrow-a-tool")
  await screen.findByRole("heading", { name: "No answers yet" })
  expect(await isShown(/^Publish the form and share it/)).toBe(true)
  await follow("Back to the questions")
  await screen.findByRole("button", { name: "Add a question" })
})

it("shares an open form that nobody answered", async () => {
  const { id } = await sampleForm("volunteer")
  await db.delete(formResponse).where(eq(formResponse.formId, id))
  await openPage(`/forms/${id}/answers`, "Alex")
  expect(await isShown(/^Share the form, and they show up here/)).toBe(true)
  await screen.findByRole("link", { name: "Answer it yourself" })
  await follow("Share the form")
  expect(await isShown("Your form’s address")).toBe(true)
})

it("downloads a spreadsheet and the photos", async () => {
  const { id } = await read("whats-broken")
  const sheet = await answer(`/forms/${id}/answers.csv`)
  expect(sheet.headers.get("content-type")).toContain("text/csv")
  const text = await sheet.text()
  expect(text.split("\r\n")).toHaveLength(40)
  expect(text.split("\r\n")[0]).toContain("What are you bringing?")
  const photos = await answer(`/forms/${id}/photos.zip`)
  expect(photos.headers.get("content-type")).toBe("application/zip")
  const bytes = new Uint8Array(await photos.arrayBuffer())
  expect(new TextDecoder().decode(bytes.slice(0, 2))).toBe("PK")
})

it("shows an answer as it was given, after its question asks for something else", async () => {
  const { id, versionId, draft } = await sampleForm("whats-broken")
  const questions = draft.questions.map((question) =>
    question.id === "q_name" ? { ...question, kind: "rating" as const } : question
  )
  const [first] = await db.select().from(formVersion).where(eq(formVersion.id, versionId!))
  await db.insert(formVersion).values({ ...first!, id: "asked-anew", number: 100, content: { ...draft, questions } })
  await db.update(form).set({ versionId: "asked-anew" }).where(eq(form.id, id))
  await read("whats-broken", { search: "?view=table" })
  await screen.findByRole("table")
  expect(rows()[0]?.textContent).toContain("Priya Nair")
  expect(screen.queryByText(/NaN/)).toBeNull()
  expect(await (await answer(`/forms/${id}/answers.csv`)).text()).toContain("Priya Nair")
})

it("keeps downloads from anyone else", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/sign-in")
  expect((await answer(`/forms/${id}/answers.csv`)).status).toBe(401)
  await openPage("/", "Theo")
  await pickFrom(/^Organization:/, /Dockside Choir/)
  await wentTo("/")
  expect((await answer(`/forms/${id}/answers.csv`)).status).toBe(404)
  expect((await answer(`/forms/${id}/photos.zip`)).status).toBe(404)
})

it("shows the first eight choices of a long list, and the rest when asked", async () => {
  const { id, versionId, draft } = await sampleForm("whats-broken")
  const [, kinds] = draft.questions
  const more = Array.from({ length: 6 }, (_, at) => newOption(`Another thing ${at + 1}`))
  const questions = draft.questions.with(1, { ...kinds!, options: [...kinds!.options, ...more] })
  await db
    .update(formVersion)
    .set({ content: { ...draft, questions } })
    .where(eq(formVersion.id, versionId!))
  await db
    .update(form)
    .set({ draft: { ...draft, questions } })
    .where(eq(form.id, id))
  await openPage(`/forms/${id}/answers?view=charts`, "Alex")
  await screen.findByText("Kitchen")
  expect(screen.queryByText("Another thing 6")).toBeNull()
  await press(/^Show all \d+$/)
  await screen.findByText("Another thing 6")
})

/** Gives the newest answer these files, and opens it. */
async function withFiles(...files: File[]) {
  const { id, orgId } = await sampleForm("whats-broken")
  const [newest] = await db
    .select()
    .from(formResponse)
    .where(eq(formResponse.formId, id))
    .orderBy(desc(formResponse.number))
    .limit(1)
  await db.delete(formAnswer).where(and(eq(formAnswer.responseId, newest!.id), eq(formAnswer.questionId, "q_photo")))
  await app.api.attachments.removeSubject({ subjectType: "response", subjectId: newest!.id })
  for (const [position, file] of files.entries()) {
    const owner = { userId: "someone", orgId, roles: ["owner"] }
    const value = await addDraft(owner, "response", {
      name: file.name,
      contentType: file.type,
      body: new Uint8Array(await file.arrayBuffer())
    })
    await app.api.attachments.attach(
      { fileIds: [value], subjectType: "response", subjectId: newest!.id },
      { author: { type: "user", userId: owner.userId } }
    )
    await db
      .insert(formAnswer)
      .values({ formId: id, responseId: newest!.id, questionId: "q_photo", position, value, words: file.name })
  }
  await read("whats-broken")
}

it("shows every photo and file of an answer", async () => {
  await withFiles(photo("front.png"), photo("back.png"), pdf("manual.pdf"))
  const ticket = openTicket()
  expect((await ticket.findByRole("link", { name: /^manual\.pdf/ })).getAttribute("href")).toContain("/files/")
  expect(ticket.getByRole("img", { name: "back.png" })).toBeTruthy()
  await pickFrom("More for this answer", "Delete the answer")
  expect(await isShown(/ and its files back\.$/)).toBe(true)
  await press("Keep it")
})

it("says what goes with an answer without files", async () => {
  await withFiles()
  await pickFrom("More for this answer", "Delete the answer")
  expect(await isShown(/^You can’t get “[^”]+” back\.$/)).toBe(true)
  await press("Keep it")
})
