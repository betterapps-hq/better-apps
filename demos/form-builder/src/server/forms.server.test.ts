import { attachment, formResponse, shortLink } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq, inArray } from "void/db"
import { goTo, opening, sampleForm } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { deleteForm } from "./forms.server"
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
