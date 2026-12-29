import { addHours } from "date-fns"
import { expect, it } from "vite-plus/test"
import { addApp, sayManyCameIn } from "../../test/copies"
import { goTo, opening, sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { readCopiesOf } from "./copies.server"

startWithSamples()

it("finds the copies of an answer among all that went out at the same moment", async () => {
  await addApp()
  const ids = await sayManyCameIn(101)
  await goTo(addHours(opening, 1))
  // This one wasn't there yet.
  await addApp({ description: "Archive" })
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const copies = await Promise.all(ids.map((id) => readCopiesOf({ orgId }, formId, id)))
  expect(copies.map((each) => each.map(({ name, state }) => `${name} ${state}`))).toEqual(
    ids.map(() => ["Café job board arrived"])
  )
})
