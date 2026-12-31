import { organization } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { answer } from "../../test/answer"
import { sampleForm, signInAs } from "../../test/samples"
import { getRequest } from "../../test/standIns/startServer"
import { startWithSamples } from "../../test/startWithSamples"
import { app } from "./app.server"
import { readBrand, saveLook } from "./brand.server"
import { addFile, filesOf } from "./files.server"
import { readPublicForm } from "./publicForm.server"
import { brandType, formType } from "./recordTypes"

startWithSamples()

const picture = { name: "picture.png", contentType: "image/png", body: new Uint8Array(8) }

/** What whoever has the browser finds when they ask the attachments feature itself for a record's files. */
async function listed(subjectType: typeof formType | typeof brandType, subjectId: string): Promise<number> {
  const { files } = await app.api.attachments.listFiles(
    { subjectType, subjectIds: [subjectId] },
    { request: getRequest() }
  )
  return files[subjectId]?.length ?? 0
}

it("shows people a form’s cover, and not the one its team is trying", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  await addFile({ userId: "alex", orgId, roles: ["owner"] }, formType, id, picture)
  expect(await listed(formType, id)).toBe(0)
  expect(await listed(brandType, orgId)).toBe(0)
  const [owner] = await db.select().from(organization).where(eq(organization.id, orgId))
  const shown = await readPublicForm(owner!.slug, "whats-broken")
  for (const url of [shown!.coverUrl!, shown!.brand.logoUrl!]) {
    expect((await answer(url)).status).toBe(200)
  }
  await signInAs("Alex")
  expect(await listed(formType, id)).toBe(2)
})

it("gives nobody the questions of a form that’s closed", async () => {
  const { orgId } = await sampleForm("how-did-it-go")
  const [owner] = await db.select().from(organization).where(eq(organization.id, orgId))
  const closed = await readPublicForm(owner!.slug, "how-did-it-go")
  const open = await readPublicForm(owner!.slug, "whats-broken")
  expect(closed).toMatchObject({ isOpen: false, content: { questions: [] } })
  expect(closed!.content.name).not.toBe("")
  expect(open!.content.questions.length).toBeGreaterThan(0)
})

it("takes away the logo that another replaced, and never brings it back", async () => {
  const { orgId } = await sampleForm("whats-broken")
  const owner = { userId: "alex", orgId, roles: ["owner"] }
  const { logoFileId: first, color } = await readBrand(orgId)
  const [second, unsaved] = [
    await addFile(owner, brandType, orgId, picture),
    await addFile(owner, brandType, orgId, picture)
  ]
  await saveLook(orgId, { color, logoFileId: second, logoColors: [] })
  const logos = ((await filesOf(brandType, [orgId])).get(orgId) ?? []).map(({ id }) => id)
  expect(logos).toEqual([second, unsaved])
  await expect(saveLook(orgId, { color, logoFileId: first, logoColors: [] })).rejects.toThrow(
    "That logo isn’t there anymore."
  )
  expect((await readBrand(orgId)).logoFileId).toBe(second)
})
