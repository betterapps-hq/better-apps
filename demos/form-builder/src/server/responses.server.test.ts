import { attachment, form, formAnswer, formResponse, formVersion } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { answer } from "../../test/answer"
import { sampleForm } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { startWithSamples } from "../../test/startWithSamples"
import type { AnswerValues } from "../answers/answerValues"
import { addDraft } from "./files.server"
import { responseType } from "./recordTypes"
import { sendAnswer } from "./responses.server"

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
