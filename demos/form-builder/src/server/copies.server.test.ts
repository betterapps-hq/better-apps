import { addHours } from "date-fns"
import { expect, it } from "vite-plus/test"
import { addApp, askForNews, sayManyCameIn } from "../../test/copies"
import { replyWith } from "../../test/receiver"
import { goTo, opening, sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { everyForm } from "../copies/webhookSettings"
import { readCopiesOf, readTroubles } from "./copies.server"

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

it("knows what one form misses behind a lot that another one does", async () => {
  await addApp({ metadata: { form: everyForm } })
  replyWith(500)
  await askForNews("Lotte Visser")
  await goTo(addHours(opening, 1))
  await sayManyCameIn(101)
  const { id: news, orgId } = await sampleForm("news")
  const member = { userId: "alex", orgId, roles: ["owner"] }
  expect(await readTroubles(member, news)).toMatchObject([{ missing: [{ formId: news }], hasMore: false }])
  const [all] = await readTroubles(member)
  expect(all?.missing).toHaveLength(102)
})
