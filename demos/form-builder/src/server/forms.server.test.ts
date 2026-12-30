import { btapAttachmentsAttachment, form, formAddress, formResponse, btapShortLinksLink } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db, eq, inArray } from "void/db"
import { goTo, opening, sampleForm } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { newQuestion } from "../questions/question"
import { app } from "./app.server"
import { addFile, filesOf } from "./files.server"
import { changeAddress, createForm, deleteForm, dropChanges, publishForm, saveDraft } from "./forms.server"
import { formType, responseType } from "./recordTypes"

startWithSamples()

it("removes a deleted form’s photos and links, a few answers at a time", async () => {
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const answers = await db.select().from(formResponse).where(eq(formResponse.formId, formId))
  const ids = [formId, ...answers.map(({ id }) => id)]
  const filesLeft = () => db.$count(btapAttachmentsAttachment, inArray(btapAttachmentsAttachment.subjectId, ids))
  const linksLeft = () => db.$count(btapShortLinksLink, inArray(btapShortLinksLink.subjectId, ids))
  expect(
    await db.$count(btapAttachmentsAttachment, eq(btapAttachmentsAttachment.subjectType, responseType))
  ).toBeGreaterThan(5)
  expect(await db.$count(btapShortLinksLink, eq(btapShortLinksLink.subjectType, formType))).toBeGreaterThan(2)

  await deleteForm({ userId: "alex", orgId, roles: ["owner"] }, formId)
  await workDone()
  expect(await linksLeft()).toBe(0)
  // One request only cleans up after ten answers, and the job does the rest in its next runs.
  expect(await filesLeft()).toBeGreaterThan(0)
  for (let run = 1; run <= 4; run += 1) {
    await goTo(new Date(opening.getTime() + run * 60_000))
  }
  expect(await filesLeft()).toBe(0)
  expect(await db.$count(btapAttachmentsAttachment)).toBeGreaterThan(0)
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

const newPicture = { name: "cover.png", contentType: "image/png", body: new Uint8Array(8) }

/** “What’s broken?” with someone of its team, and what they do with its cover. */
async function withCovers() {
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  return {
    formId,
    owner,
    upload: () => addFile(owner, formType, formId, newPicture),
    /** Saves another cover, or none. */
    async save(coverFileId: string | null) {
      const { draft, updatedAt } = await sampleForm("whats-broken")
      await saveDraft(owner, formId, { ...draft, coverFileId }, updatedAt)
    },
    covers: async () => ((await filesOf(formType, [formId])).get(formId) ?? []).map(({ id }) => id)
  }
}

it("keeps the published cover and the one the team is trying, and no others", async () => {
  const { formId, owner, upload, save, covers } = await withCovers()
  const [published] = await covers()
  const [first, second] = [await upload(), await upload()]
  await save(first)
  await save(second)
  expect(await covers()).toEqual([published, second])
  await publishForm(owner, formId)
  expect(await covers()).toEqual([second])
  const third = await upload()
  await save(third)
  await dropChanges(owner, formId)
  expect(await covers()).toEqual([second])
})

it("leaves a cover alone that a teammate just added, and takes it off later if they never saved it", async () => {
  const { formId, owner, upload, covers } = await withCovers()
  const [published] = await covers()
  const theirs = await upload()
  await publishForm(owner, formId)
  expect(await covers()).toEqual([published, theirs])
  await goTo(new Date(opening.getTime() + 2 * 60 * 60_000))
  await publishForm(owner, formId)
  expect(await covers()).toEqual([published])
})

it("publishes nothing when a teammate saves at the same moment, and keeps what they saved", async () => {
  const { formId, owner, upload, save, covers } = await withCovers()
  const [published] = await covers()
  const theirs = await upload()
  const { versionId } = await sampleForm("whats-broken")
  const emit = app.emit.bind(app)
  vi.spyOn(app, "emit").mockImplementationOnce(async (...args: Parameters<typeof app.emit>) => {
    await save(theirs)
    return emit(...args)
  })
  await expect(publishForm(owner, formId)).rejects.toThrow("Someone else changed this form while you had it open.")
  expect(await sampleForm("whats-broken")).toMatchObject({ versionId, draft: { coverFileId: theirs } })
  expect(await covers()).toEqual([published, theirs])
})
