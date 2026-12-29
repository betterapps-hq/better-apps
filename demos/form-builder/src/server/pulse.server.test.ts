import { form, formResponse } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import {
  changeAddress,
  closeForm,
  deleteForm,
  duplicateForm,
  openForm,
  publishForm,
  saveClosedWords,
  saveDraft
} from "./forms.server"
import { readPulse } from "./pulse.server"
import { deleteAnswer } from "./responses.server"

startWithSamples()

it("changes with everything a teammate does to a form, and with every answer", async () => {
  const { id, orgId, draft, updatedAt } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  let last = await readPulse(owner, id)
  expect(await readPulse(owner, id)).toBe(last)

  const [answer] = await db.select().from(formResponse).where(eq(formResponse.formId, id)).limit(1)
  const changes = [
    () => closeForm(owner, id, "We’re full."),
    () => saveClosedWords(owner, id, "We’re full until March."),
    () => openForm(owner, id),
    () => publishForm(owner, id),
    () => changeAddress(owner, id, "repairs"),
    () => saveDraft(owner, id, { ...draft, name: "Repairs" }, updatedAt),
    () => db.insert(formResponse).values({ ...answer!, id: "one-more", number: 999, createdAt: new Date() }),
    () => db.update(formResponse).set({ changedAt: new Date() }).where(eq(formResponse.id, "one-more")),
    () => deleteAnswer(owner, id, "one-more")
  ]
  for (const change of changes) {
    await change()
    const now = await readPulse(owner, id)
    expect(now).not.toBe(last)
    last = now
  }
})

it("changes for the list of forms with any of them, and only for the organization that has them", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  const another = { orgId: "another", roles: ["owner"] }
  const others = await readPulse(another)
  const seen = [await readPulse(owner)]
  const copy = await duplicateForm(owner, id)
  seen.push(await readPulse(owner))
  await db.update(form).set({ status: "closed" }).where(eq(form.id, id))
  seen.push(await readPulse(owner))
  await deleteForm(owner, copy)
  seen.push(await readPulse(owner))
  expect(new Set(seen).size).toBe(4)
  expect(await readPulse(another)).toBe(others)
})
