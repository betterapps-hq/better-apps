import { attachment, form, formAnswer, formResponse, formVersion } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { answer } from "../../test/answer"
import { sampleForm } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { startWithSamples } from "../../test/startWithSamples"
import type { AnswerValues } from "../answers/answerValues"
import { newQuestion } from "../questions/question"
import { app } from "./app.server"
import { addDraft } from "./files.server"
import { responseType } from "./recordTypes"
import { changeAnswer, sendAnswer } from "./responses.server"

startWithSamples()

const filled = { q_thing: ["A toaster"], q_name: ["Sam Okafor"], q_email: ["sam@example.com"] }

/** Sends an answer to “What’s broken?”, as whoever has the browser. */
async function send(values: AnswerValues, responseId: string = crypto.randomUUID()) {
  const { id: formId, versionId } = await sampleForm("whats-broken")
  return sendAnswer({ formId, versionId: versionId!, responseId, values, via: null }, getRequest())
}

const photoQuestion = async () =>
  (await sampleForm("whats-broken")).draft.questions.find(({ kind }) => kind === "file")!

/** A file that someone uploaded for an answer they haven't sent. */
async function upload(userId: string, contentType = "image/png") {
  const file = { name: "toaster", contentType, body: new Uint8Array(8) }
  return addDraft({ type: "user", userId } as never, responseType, file)
}

/** Visits as someone without an account, as whoever answers a form does. */
async function visit() {
  const headers = { "content-type": "application/json" }
  const response = await answer("/api/auth/sign-in/anonymous", { method: "POST", headers, body: "{}" })
  const { user } = (await response.json()) as { user: { id: string } }
  return user.id
}

it("saves an answer once, however often it’s sent", async () => {
  const { id: formId } = await sampleForm("whats-broken")
  const responseId = crypto.randomUUID()
  const first = await send(filled, responseId)
  expect(first).toMatchObject({ state: "sent", number: 39 })
  expect(await send(filled, responseId)).toEqual(first)
  expect(await db.$count(formResponse, eq(formResponse.formId, formId))).toBe(39)
  expect(await db.$count(formAnswer, eq(formAnswer.responseId, responseId))).toBe(3)
})

it("checks what the page should have", async () => {
  expect(await send({ q_name: ["Sam"], q_email: ["sam"] })).toEqual({
    state: "wrong",
    problems: { q_thing: "This one has to be answered.", q_email: "Add an @ and the rest of the address." }
  })
})

it("refuses an answer to a form that isn’t there", async () => {
  const { id } = await sampleForm("whats-broken")
  await db.delete(formVersion).where(eq(formVersion.formId, id))
  await expect(send(filled)).rejects.toThrow("This form isn’t there anymore.")
})

it("only takes files that whoever sends them uploaded, of the right kind", async () => {
  const { id: questionId } = await photoQuestion()
  const someone = await visit()
  const [theirs, wrong] = [await upload("someone-else"), await upload(someone, "application/zip")]
  expect(await send({ ...filled, [questionId]: [theirs] })).toEqual({
    state: "wrong",
    problems: { [questionId]: "This file didn’t arrive. Add it again." }
  })
  expect(await send({ ...filled, [questionId]: [wrong] })).toEqual({
    state: "wrong",
    problems: { [questionId]: "This one isn’t a photo. Choose a photo." }
  })
  const mine = await upload(someone)
  expect(await send({ ...filled, [questionId]: [mine] })).toMatchObject({ state: "sent" })
  const [kept] = await db.select().from(attachment).where(eq(attachment.fileId, mine))
  expect(kept?.subjectType).toBe(responseType)
})

/** How many files are on an answer. */
const filesOn = async (responseId: string) => db.$count(attachment, eq(attachment.subjectId, responseId))

/** Lets the server stop once, right after an answer is saved and before its files are on it. */
function stopBeforeFiles() {
  vi.spyOn(app.api.attachments, "attach").mockRejectedValueOnce(new Error("The server stopped."))
}

it("refuses more files than an answer can have, before it saves anything", async () => {
  const { id: questionId } = await photoQuestion()
  const { versionId, draft } = await sampleForm("whats-broken")
  const more = newQuestion({ kind: "file", title: "The parts" })
  const content = { ...draft, questions: [...draft.questions, more] }
  await db.update(formVersion).set({ content }).where(eq(formVersion.id, versionId!))
  const someone = await visit()
  const [first, second] = [[], []] as [string[], string[]]
  for (let index = 0; index < 6; index += 1) {
    first.push(await upload(someone))
    second.push(await upload(someone))
  }
  const responseId = crypto.randomUUID()
  expect(await send({ ...filled, [questionId]: first, [more.id]: second }, responseId)).toEqual({
    state: "wrong",
    problems: { [more.id]: "An answer can have up to 10 files in all. Remove 2 here." }
  })
  expect(await db.$count(formResponse, eq(formResponse.id, responseId))).toBe(0)
  const fewer = { ...filled, [questionId]: first, [more.id]: second.slice(2) }
  expect(await send(fewer, responseId)).toMatchObject({ state: "sent" })
  expect(await filesOn(responseId)).toBe(10)
})

it("puts the files on an answer that was saved without them, once it’s sent again", async () => {
  const { id: questionId } = await photoQuestion()
  const values = { ...filled, [questionId]: [await upload(await visit())] }
  const responseId = crypto.randomUUID()
  stopBeforeFiles()
  await expect(send(values, responseId)).rejects.toThrow("The server stopped.")
  expect(await filesOn(responseId)).toBe(0)
  expect(await send(values, responseId)).toMatchObject({ state: "sent" })
  expect(await filesOn(responseId)).toBe(1)
})

it("puts the files on a changed answer that was saved without them, once it’s sent again", async () => {
  const { id: questionId } = await photoQuestion()
  const someone = await visit()
  const [before, after] = [await upload(someone), await upload(someone)]
  const responseId = crypto.randomUUID()
  const result = await send({ ...filled, [questionId]: [before] }, responseId)
  await answer(new URL((result as { changeUrl: string }).changeUrl).pathname)
  const change = () => changeAnswer(responseId, { ...filled, [questionId]: [after] }, getRequest())
  stopBeforeFiles()
  await expect(change()).rejects.toThrow("The server stopped.")
  expect(await filesOn(responseId)).toBe(0)
  expect(await change()).toEqual({ state: "changed" })
  const [kept] = await db.select().from(attachment).where(eq(attachment.subjectId, responseId))
  expect(kept?.fileId).toBe(after)
})

it("gives no private link when answers can’t be changed", async () => {
  const { versionId, draft } = await sampleForm("whats-broken")
  const content = { ...draft, thanks: { ...draft.thanks, allowsChanges: false } }
  await db.update(formVersion).set({ content }).where(eq(formVersion.id, versionId!))
  expect(await send(filled)).toMatchObject({ state: "sent", changeUrl: null })
})

it("takes nothing once the form is closed", async () => {
  const { id } = await sampleForm("whats-broken")
  await db.update(form).set({ status: "closed" }).where(eq(form.id, id))
  expect(await send(filled)).toEqual({ state: "closed" })
})
