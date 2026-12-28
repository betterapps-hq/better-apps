import { attachment, form, formAddress, formResponse, shortLink } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq, inArray } from "void/db"
import { goTo, opening, sampleForm } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { newQuestion } from "../questions/question"
import { changeAddress, createForm, deleteForm, publishForm } from "./forms.server"
import { formType, responseType } from "./recordTypes"

startWithSamples()

it("removes a deleted form’s photos and links, a few answers at a time", async () => {
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const answers = await db.select().from(formResponse).where(eq(formResponse.formId, formId))
  const ids = [formId, ...answers.map(({ id }) => id)]
  const filesLeft = () => db.$count(attachment, inArray(attachment.subjectId, ids))
  const linksLeft = () => db.$count(shortLink, inArray(shortLink.subjectId, ids))
  expect(await db.$count(attachment, eq(attachment.subjectType, responseType))).toBeGreaterThan(5)
  expect(await db.$count(shortLink, eq(shortLink.subjectType, formType))).toBeGreaterThan(2)

  await deleteForm({ userId: "alex", orgId, roles: ["owner"] }, formId)
  await workDone()
  expect(await linksLeft()).toBe(0)
  // One request only cleans up after ten answers, and the job does the rest in its next runs.
  expect(await filesLeft()).toBeGreaterThan(0)
  for (let run = 1; run <= 4; run += 1) {
    await goTo(new Date(opening.getTime() + run * 60_000))
  }
  expect(await filesLeft()).toBe(0)
  expect(await db.$count(attachment)).toBeGreaterThan(0)
})

it("never lets an address open another form, even when two are published at once", async () => {
  const { orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  const content = { name: "Fix day", questions: [newQuestion({ title: "Your name" })] }
  const ids = [await createForm(owner, content), await createForm(owner, content)]
  await Promise.allSettled(ids.map((id) => publishForm(owner, id)))
  // The one that lost its address was left as it was, so publishing it again gives it the next.
  for (const id of ids) {
    await publishForm(owner, id)
  }
  const forms = await db.select().from(form).where(inArray(form.id, ids))
  expect(forms.map(({ slug }) => slug).toSorted()).toEqual(["fix-day", "fix-day-2"])
  for (const { id, slug } of forms) {
    const [address] = await db.select().from(formAddress).where(eq(formAddress.slug, slug!))
    expect(address?.formId).toBe(id)
  }
})

it("gives a form back an address it had", async () => {
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  await changeAddress(owner, formId, "repairs")
  await changeAddress(owner, formId, "whats-broken")
  expect((await sampleForm("whats-broken")).id).toBe(formId)
  await expect(changeAddress(owner, formId, "volunteer")).rejects.toThrow("Another of your forms has that address")
  expect(await db.$count(formAddress, eq(formAddress.formId, formId))).toBe(2)
})
