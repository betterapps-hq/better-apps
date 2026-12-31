import { addHours, addMinutes } from "date-fns"
import { expect, it, vi } from "vite-plus/test"
import { addApp, askForNews, manyComeIn } from "../../test/copies"
import { everythingReceived, replyWith } from "../../test/receiver"
import { goTo, opening, sampleForm } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"
import { toEvents, usualMoments } from "../copies/moments"
import { everyForm } from "../copies/webhookSettings"
import { app } from "./app.server"
import { readCopiesOf, readTroubles } from "./copies.server"
import { deleteForm } from "./forms.server"
import { deleteAnswer } from "./responses.server"

startWithSamples()

it("finds the copies of an answer among all that went out at the same moment", async () => {
  await addApp()
  const ids = await manyComeIn(101)
  await goTo(addHours(opening, 1))
  // This one wasn't there yet.
  await addApp({ description: "Archive" })
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const copies = await Promise.all(ids.map((id) => readCopiesOf({ orgId }, formId, id)))
  expect(copies.map((each) => each.map(({ name, state }) => `${name} ${state}`))).toEqual(
    ids.map(() => ["Café job board arrived"])
  )
})

it("finds the last copy that an app got, also once it doesn’t hear of changes anymore", async () => {
  const { id: formId, orgId, draft } = await sampleForm("whats-broken")
  const say = async (type: "response.created" | "response.updated") => {
    const response = { id: "answer-1", title: "Red bicycle", via: null, answers: [] }
    await app.emit(type, { orgId, form: { id: formId, name: draft.name }, response })
    await workDone()
  }
  const states = async () =>
    (await readCopiesOf({ orgId }, formId, "answer-1")).map(({ name, state }) => `${name} ${state}`).sort()

  const { appId } = await addApp()
  await say("response.created")
  await goTo(addHours(opening, 1))
  const { appId: laterId } = await addApp({ description: "Archive" })
  expect(await states()).toEqual(["Café job board arrived"])

  replyWith(500)
  await say("response.updated")
  for (const destinationId of [appId, laterId]) {
    await app.api.webhooks.update({ destinationId, events: toEvents({ ...usualMoments, updated: false }, false) })
  }
  const bothMiss = ["Archive missing", "Café job board missing"]
  await goTo(addHours(opening, 2))
  await say("response.updated")
  expect(await states()).toEqual(bothMiss)
  // Also behind many of them.
  for (let hour = 3; hour <= 13; hour++) {
    await goTo(addHours(opening, hour))
    await say("response.updated")
  }
  expect(await states()).toEqual(bothMiss)
})

it("finds the last copy of an app behind more than are looked through", async () => {
  const { id: formId, orgId, draft } = await sampleForm("whats-broken")
  const say = async (type: "response.created" | "response.updated") => {
    const response = { id: "answer-1", title: "Red bicycle", via: null, answers: [] }
    await app.emit(type, { orgId, form: { id: formId, name: draft.name }, response })
    await workDone()
  }
  await addApp({ events: ["response.created"] })
  replyWith(500)
  await say("response.created")
  // Nobody ever sent this one anything about the answer.
  await addApp({ description: "Archive", events: ["response.deleted"] })
  // Theirs only wait, and are newer.
  for (let number = 1; number <= 50; number++) {
    const { appId } = await addApp({ description: `Board ${number}`, events: ["response.updated"] })
    await app.api.webhooks.update({ destinationId: appId, status: "paused" })
  }
  for (let change = 1; change <= 21; change++) {
    await goTo(addHours(opening, change))
    await say("response.updated")
  }
  const copies = await readCopiesOf({ orgId }, formId, "answer-1")
  expect(copies).toHaveLength(51)
  expect(copies.find(({ name }) => name === "Café job board")).toMatchObject({ state: "missing" })
})

it("knows what one form misses behind a lot that another one does", async () => {
  await addApp({ metadata: { form: everyForm } })
  replyWith(500)
  await askForNews("Lotte Visser")
  await goTo(addHours(opening, 1))
  await manyComeIn(101)
  const { id: news, orgId } = await sampleForm("news")
  const member = { userId: "alex", orgId, roles: ["owner"] }
  expect(await readTroubles(member, news)).toMatchObject([{ missing: [{ formId: news }], hasMore: false }])
  const [all] = await readTroubles(member)
  expect(all?.missing).toHaveLength(102)
})

it("tells an app once that an answer is deleted, also when two people delete it", async () => {
  await addApp()
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const [answer] = await manyComeIn(1)
  const alex = { userId: "alex", orgId, roles: ["owner"] }
  await deleteAnswer(alex, formId, answer!)
  await deleteAnswer(alex, formId, answer!)
  await workDone()
  await goTo(addHours(opening, 1))
  // The answer itself hadn't gone out yet, so the app never gets it.
  expect(everythingReceived().map(({ body }) => JSON.parse(body).type)).toEqual(["response.deleted"])
})

it("still tells an app that an answer is deleted when its photos couldn’t be removed at first", async () => {
  await addApp()
  const { id: formId, orgId } = await sampleForm("whats-broken")
  const [answer] = await manyComeIn(1)
  // The app is away too, so what it should hear is still waiting when the rest is tried again.
  replyWith(500)
  const removing = vi.spyOn(app.api.attachments, "removeSubject").mockRejectedValue(new Error("The storage is away."))
  const reported = vi.spyOn(console, "error").mockImplementation(() => undefined)
  await deleteAnswer({ userId: "alex", orgId, roles: ["owner"] }, formId, answer!)
  await workDone()
  expect(removing).toHaveBeenCalledOnce()
  expect(reported).toHaveBeenCalledOnce()
  removing.mockRestore()
  reported.mockRestore()
  const refused = everythingReceived().length
  replyWith(200)
  await goTo(addHours(opening, 1))
  const arrived = everythingReceived().slice(refused)
  expect(arrived.map(({ body }) => JSON.parse(body))).toMatchObject([
    { type: "response.deleted", data: { response: { id: answer } } }
  ])
})

it.each(["answer", "form"] as const)(
  "never sends what a deleted %s said, however long its files stay",
  async (kind) => {
    await addApp({ metadata: { form: everyForm }, events: ["response.created", "response.deleted", "form.deleted"] })
    const { id: formId, orgId } = await sampleForm("whats-broken")
    const alex = { userId: "alex", orgId, roles: ["owner"] }
    // It waits for the next run.
    const [answer] = await manyComeIn(1)
    const removing = vi.spyOn(app.api.attachments, "removeSubject").mockRejectedValue(new Error("The storage is away."))
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await (kind === "answer" ? deleteAnswer(alex, formId, answer!) : deleteForm(alex, formId))
    await workDone()
    for (let minute = 1; minute <= 10; minute++) {
      await goTo(addMinutes(opening, minute))
    }
    const types = () => everythingReceived().map(({ body }) => JSON.parse(body).type)
    const told = [kind === "answer" ? "response.deleted" : "form.deleted"]
    expect(removing.mock.calls.length).toBeGreaterThan(1)
    expect(types()).toEqual(told)
    removing.mockRestore()
    reported.mockRestore()
    await goTo(addHours(opening, 3))
    expect(types()).toEqual(told)
  }
)
