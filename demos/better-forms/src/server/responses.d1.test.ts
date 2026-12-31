// The other tests keep their data on the SQLite that D1 is made of. This one asks D1 itself, which has limits and a way
// of saving several things at once that are its own.
import { afterAll, beforeAll, expect, it } from "vite-plus/test"
import { createTestEnv, type TestEnv } from "void/testing"
import { newFormContent } from "../forms/formContent"
import { newQuestion } from "../questions/question"

let local: TestEnv
beforeAll(async () => {
  local = await createTestEnv({ vars: { VITE_FORMS_URL: "http://forms.localhost" } })
})
afterAll(() => local.dispose())

const owner = { userId: "alex", orgId: "cafe", roles: ["owner"] }
const content = newFormContent({
  name: "What’s broken?",
  questions: [
    newQuestion({ id: "q_thing", title: "What are you bringing?", isRequired: true }),
    newQuestion({ id: "q_name", title: "Your name" }),
    newQuestion({ id: "q_stars", title: "How is it so far?", kind: "rating" })
  ]
})

it("keeps a form and its answers in D1", async () => {
  await local.run(async () => {
    const { db, eq } = await import("void/db")
    const { form, formAnswer, formResponse, organization, user } = await import("@schema")
    const { readCharts } = await import("./charts.server")
    const { isAmong } = await import("./isAmong")
    const { createForm, deleteForm, publishForm } = await import("./forms.server")
    const { listAnswers, sendAnswer } = await import("./responses.server")
    const now = new Date()
    await db
      .insert(user)
      .values({ id: "alex", name: "Alex", email: "alex@example.com", createdAt: now, updatedAt: now })
    await db
      .insert(organization)
      .values({ id: "cafe", name: "Harbor Repair Café", slug: "harbor-repair", createdAt: now })
    const formId = await createForm(owner, content)
    await publishForm(owner, formId)
    const [published] = await db.select().from(form).where(eq(form.id, formId))
    expect(published).toMatchObject({ slug: "whats-broken", status: "open" })

    const send = (secret: string, thing: string) =>
      sendAnswer(
        {
          formId,
          versionId: published!.versionId!,
          secret,
          values: { q_thing: [thing], q_name: ["Sam"], q_stars: ["5"] },
          via: null
        },
        new Request("http://forms.localhost/f/harbor-repair/whats-broken")
      )
    // Sent twice at once, as on a bad connection, it's still one answer.
    const [once] = await Promise.all([send("one", "A toaster"), send("one", "A toaster")])
    expect(once).toMatchObject({ state: "sent", number: 1 })
    expect(await send("two", "A lamp")).toMatchObject({ state: "sent", number: 2 })
    const { answers } = await listAnswers(owner, { formId, show: 50 })
    expect(answers.map(({ number, summary }) => [number, summary.title])).toEqual([
      [2, "A lamp"],
      [1, "A toaster"]
    ])
    expect((await listAnswers(owner, { formId, show: 50, search: "toast" })).found).toBe(1)
    expect((await readCharts(owner, formId, now)).counts).toEqual({ q_stars: { 5: 2 } })
    // D1 takes 100 values in a statement, and a form can have asked more questions than that.
    const questionIds = [...Array.from({ length: 150 }, (_, index) => `q_${index}`), "q_stars"]
    expect(await db.$count(formAnswer, isAmong(formAnswer.questionId, questionIds))).toBe(2)

    // Once a question asks for something else, what people said to it before isn't counted as that.
    const questions = content.questions.map((question) =>
      question.id === "q_name" ? { ...question, kind: "rating" as const } : question
    )
    await db
      .update(form)
      .set({ draft: { ...content, questions } })
      .where(eq(form.id, formId))
    await publishForm(owner, formId)
    expect((await readCharts(owner, formId, now)).counts).toEqual({ q_stars: { 5: 2 } })

    await deleteForm(owner, formId)
    expect(await db.$count(formResponse)).toBe(0)
  })
})
