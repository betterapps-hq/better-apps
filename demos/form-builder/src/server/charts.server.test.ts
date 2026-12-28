import { formVersion } from "@schema"
import { expect, it } from "vite-plus/test"
import { db, eq } from "void/db"
import { opening, sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { newQuestion } from "../questions/question"
import { readCharts } from "./charts.server"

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
