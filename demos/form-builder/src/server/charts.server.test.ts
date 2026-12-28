import { form, formVersion } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { opening, sampleForm } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { startWithSamples } from "../../test/startWithSamples"
import { newFormContent } from "../forms/formContent"
import { newOption, newQuestion, type Question } from "../questions/question"
import { readCharts } from "./charts.server"
import { createForm, publishForm } from "./forms.server"
import { sendAnswer } from "./responses.server"

startWithSamples()

it("counts the answers of a form that asked more questions than D1 takes values in a statement", async () => {
  const { id: formId, orgId, versionId, draft } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  const before = await readCharts(owner, formId, opening)
  const more = Array.from({ length: 100 }, (_, index) => [
    newQuestion({ kind: "rating", title: `Part ${index}` }),
    newQuestion({ kind: "file", accepts: "photos", title: `Photo ${index}` })
  ]).flat()
  const content = { ...draft, questions: [...draft.questions, ...more] }
  await db.update(formVersion).set({ content }).where(eq(formVersion.id, versionId!))
  const { counts, photos, allPhotos } = await readCharts(owner, formId, opening)
  expect(Object.keys(counts).length).toBeGreaterThan(0)
  expect(allPhotos).toBeGreaterThan(0)
  expect({ counts, photos, allPhotos }).toEqual({
    counts: before.counts,
    photos: before.photos,
    allPhotos: before.allPhotos
  })
})

/** Asks a question in one way after another, and answers each once. Gives back what the charts count in the end. */
async function askInTurn(turns: readonly (readonly [Partial<Question>, string?])[]) {
  const { orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  const formId = await createForm(owner, { name: "Fix day" })
  for (const [question, value] of turns) {
    const draft = newFormContent({ name: "Fix day", questions: [newQuestion({ id: "q_one", ...question })] })
    await db.update(form).set({ draft }).where(eq(form.id, formId))
    await publishForm(owner, formId)
    const [asked] = await db.select().from(form).where(eq(form.id, formId))
    const answer = { formId, versionId: asked!.versionId!, secret: crypto.randomUUID(), via: null }
    expect(await sendAnswer({ ...answer, values: value ? { q_one: [value] } : {} }, getRequest())).toMatchObject({
      state: "sent"
    })
  }
  return readCharts(owner, formId, opening)
}

it("doesn’t count a number as stars once its question asks for a rating", async () => {
  const { counts } = await askInTurn([
    [{ kind: "number", title: "How many?" }, "5"],
    [{ kind: "rating", title: "How was it?" }, "1"]
  ])
  expect(counts).toEqual({ q_one: { 1: 1 } })
})

it("doesn’t count words as photos once their question asks for one", async () => {
  const { allPhotos } = await askInTurn([
    [{ title: "What is it?" }, "A toaster"],
    [{ kind: "file", accepts: "photos", title: "Add a photo" }]
  ])
  expect(allPhotos).toBe(0)
})

it("counts choices together, however people picked them", async () => {
  const options = [{ ...newOption("Morning"), id: "o_morning" }]
  const { counts } = await askInTurn([
    [{ kind: "oneChoice", title: "When?", options }, "o_morning"],
    [{ kind: "dropdown", title: "When?", options }, "o_morning"]
  ])
  expect(counts).toEqual({ q_one: { o_morning: 2 } })
})
