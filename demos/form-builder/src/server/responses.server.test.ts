import { btapAttachmentsAttachment, btapAttachmentsFile, form, formAnswer, formResponse, formVersion } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { answer } from "../../test/answer"
import { sampleForm } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { startWithSamples } from "../../test/startWithSamples"
import type { AnswerValues } from "../answers/answerValues"
import { newQuestion, type Question } from "../questions/question"
import { app } from "./app.server"
import { addDraft } from "./files.server"
import { formType, responseType } from "./recordTypes"
import { changeAnswer, responseIdFor, sendAnswer, type SendResult } from "./responses.server"

startWithSamples()

const filled = { q_thing: ["A toaster"], q_name: ["Sam Okafor"], q_email: ["sam@example.com"] }

/** Sends an answer to “What’s broken?”, as whoever has the browser. */
async function send(values: AnswerValues, secret: string = crypto.randomUUID()) {
  const { id: formId, versionId } = await sampleForm("whats-broken")
  return sendAnswer({ formId, versionId: versionId!, secret, values, via: null }, getRequest())
}

/** The secret of an answer that “What’s broken?” gets, and the id that comes from it. */
async function newAnswer() {
  const secret = crypto.randomUUID()
  return { secret, responseId: await responseIdFor((await sampleForm("whats-broken")).id, secret) }
}

/** Has “What’s broken?” ask these too. */
async function ask(...more: Question[]) {
  const { versionId, draft } = await sampleForm("whats-broken")
  const content = { ...draft, questions: [...draft.questions, ...more] }
  await db.update(formVersion).set({ content }).where(eq(formVersion.id, versionId!))
}

/** Follows the private link that came with an answer, which gives this browser access. */
async function openLink(result: SendResult) {
  await answer(new URL(result.state === "sent" ? result.changeUrl! : "/").pathname)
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
  const { secret, responseId } = await newAnswer()
  const first = await send(filled, secret)
  expect(first).toMatchObject({ state: "sent", number: 39 })
  expect(await send(filled, secret)).toEqual(first)
  expect(await db.$count(formResponse, eq(formResponse.formId, formId))).toBe(39)
  expect(await db.$count(formAnswer, eq(formAnswer.responseId, responseId))).toBe(3)
})

it("gives nobody a private link for knowing where an answer is", async () => {
  const { secret, responseId } = await newAnswer()
  const first = await send(filled, secret)
  const other = await send(filled, responseId)
  expect(other).toMatchObject({ state: "sent", number: 40 })
  expect(other).not.toMatchObject({ changeUrl: (first as { changeUrl: string }).changeUrl })
})

it("keeps the private link of an answer from the form’s own team, who can share the form", async () => {
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const { secret, responseId } = await newAnswer()
  await send(filled, secret)
  const asMember = { actor: { userId: "theo", orgId, roles: ["member"] } }
  const linksOf = async (subjectType: typeof formType | typeof responseType, subjectId: string) =>
    (await app.api.shortLinks.list({ subjectType, subjectId }, asMember)).links

  expect((await linksOf(responseType, responseId)).filter(({ code, shortUrl }) => code ?? shortUrl)).toEqual([])
  const [link] = await linksOf(formType, formId)
  const { link: changed } = await app.api.shortLinks.update({ linkId: link!.id, enabled: false }, asMember)
  expect(changed.enabled).toBe(false)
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
  const [kept] = await db.select().from(btapAttachmentsAttachment).where(eq(btapAttachmentsAttachment.fileId, mine))
  expect(kept?.subjectType).toBe(responseType)
})

it("refuses a file that can’t go on an answer anymore, before it saves anything", async () => {
  const { id: questionId } = await photoQuestion()
  const someone = await visit()
  const [expired, used] = [await upload(someone), await upload(someone)]
  await db.update(btapAttachmentsFile).set({ expiresAt: new Date() }).where(eq(btapAttachmentsFile.id, expired))
  expect(await send({ ...filled, [questionId]: [used] })).toMatchObject({ state: "sent" })
  const before = await db.$count(formResponse)
  for (const file of [expired, used]) {
    expect(await send({ ...filled, [questionId]: [file] })).toEqual({
      state: "wrong",
      problems: { [questionId]: "This file didn’t arrive. Add it again." }
    })
  }
  expect(await db.$count(formResponse)).toBe(before)
})

it("refuses a change with a file that expired, and keeps the answer as it was", async () => {
  const { id: questionId } = await photoQuestion()
  const someone = await visit()
  const [kept, expired] = [await upload(someone), await upload(someone)]
  await db.update(btapAttachmentsFile).set({ expiresAt: new Date() }).where(eq(btapAttachmentsFile.id, expired))
  const { secret, responseId } = await newAnswer()
  await openLink(await send({ ...filled, [questionId]: [kept] }, secret))
  expect(await changeAnswer(responseId, { ...filled, [questionId]: [expired] }, getRequest())).toEqual({
    state: "wrong",
    problems: { [questionId]: "This file didn’t arrive. Add it again." }
  })
  const [still] = await db
    .select()
    .from(btapAttachmentsAttachment)
    .where(eq(btapAttachmentsAttachment.subjectId, responseId))
  expect(still?.fileId).toBe(kept)
})

it("doesn’t look for more files than an answer can have", async () => {
  const { id: questionId } = await photoQuestion()
  await visit()
  const looks = vi.spyOn(app.api.attachments, "getFile")
  const many = Array.from({ length: 60 }, (_, index) => `file-${index}`)
  expect(await send({ ...filled, [questionId]: many })).toEqual({
    state: "wrong",
    problems: { [questionId]: "Add up to 10 files." }
  })
  expect(looks).toHaveBeenCalledTimes(10)
})

/** How many files are on an answer. */
const filesOn = async (responseId: string) =>
  db.$count(btapAttachmentsAttachment, eq(btapAttachmentsAttachment.subjectId, responseId))

/** Lets the server stop once, right after an answer is saved and before its files are on it. */
function stopBeforeFiles() {
  vi.spyOn(app.api.attachments, "attach").mockRejectedValueOnce(new Error("The server stopped."))
}

it("refuses more files than an answer can have, before it saves anything", async () => {
  const { id: questionId } = await photoQuestion()
  const more = newQuestion({ kind: "file", title: "The parts" })
  await ask(more)
  const someone = await visit()
  const [first, second] = [[], []] as [string[], string[]]
  for (let index = 0; index < 6; index += 1) {
    first.push(await upload(someone))
    second.push(await upload(someone))
  }
  const { secret, responseId } = await newAnswer()
  expect(await send({ ...filled, [questionId]: first, [more.id]: second }, secret)).toEqual({
    state: "wrong",
    problems: { [more.id]: "An answer can have up to 10 files in all. Remove 2 here." }
  })
  expect(await db.$count(formResponse, eq(formResponse.id, responseId))).toBe(0)
  const fewer = { ...filled, [questionId]: first, [more.id]: second.slice(2) }
  expect(await send(fewer, secret)).toMatchObject({ state: "sent" })
  expect(await filesOn(responseId)).toBe(10)
})

it("puts the files on an answer that was saved without them, once it’s sent again", async () => {
  const { id: questionId } = await photoQuestion()
  const values = { ...filled, [questionId]: [await upload(await visit())] }
  const { secret, responseId } = await newAnswer()
  stopBeforeFiles()
  await expect(send(values, secret)).rejects.toThrow("The server stopped.")
  expect(await filesOn(responseId)).toBe(0)
  expect(await send(values, secret)).toMatchObject({ state: "sent" })
  expect(await filesOn(responseId)).toBe(1)
})

it("puts the files on a changed answer that was saved without them, once it’s sent again", async () => {
  const { id: questionId } = await photoQuestion()
  const someone = await visit()
  const [before, after] = [await upload(someone), await upload(someone)]
  const { secret, responseId } = await newAnswer()
  const result = await send({ ...filled, [questionId]: [before] }, secret)
  await openLink(result)
  const change = () => changeAnswer(responseId, { ...filled, [questionId]: [after] }, getRequest())
  stopBeforeFiles()
  await expect(change()).rejects.toThrow("The server stopped.")
  expect(await filesOn(responseId)).toBe(0)
  expect(await change()).toEqual({ state: "changed" })
  const [kept] = await db
    .select()
    .from(btapAttachmentsAttachment)
    .where(eq(btapAttachmentsAttachment.subjectId, responseId))
  expect(kept?.fileId).toBe(after)
})

it("saves a change to more questions than D1 takes values in a statement", async () => {
  const stars = Array.from({ length: 100 }, (_, index) => newQuestion({ kind: "rating", title: `Part ${index}` }))
  await ask(...stars)
  const { secret, responseId } = await newAnswer()
  await openLink(await send(filled, secret))
  const values = { ...filled, ...Object.fromEntries(stars.map(({ id }) => [id, ["5"]])) }
  expect(await changeAnswer(responseId, values, getRequest())).toEqual({ state: "changed" })
  expect(await db.$count(formAnswer, eq(formAnswer.responseId, responseId))).toBe(103)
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

it("takes nothing once the form is closed while an answer is being checked", async () => {
  const { id: questionId } = await photoQuestion()
  const photo = await upload(await visit())
  const { id, lastNumber } = await sampleForm("whats-broken")
  const look = app.api.attachments.getFile
  vi.spyOn(app.api.attachments, "getFile").mockImplementationOnce(async (...args) => {
    await db.update(form).set({ status: "closed" }).where(eq(form.id, id))
    return look(...args)
  })
  const secret = crypto.randomUUID()
  expect(await send({ ...filled, [questionId]: [photo] }, secret)).toEqual({ state: "closed" })
  const responseId = await responseIdFor(id, secret)
  expect(await db.$count(formResponse, eq(formResponse.id, responseId))).toBe(0)
  expect(await db.$count(formAnswer, eq(formAnswer.responseId, responseId))).toBe(0)
  expect(await filesOn(responseId)).toBe(0)
  expect(await sampleForm("whats-broken")).toMatchObject({ lastNumber })
})
