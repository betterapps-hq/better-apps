// What happens between the café and another app that gets a copy of its answers.
import { form, formAnswer, formResponse } from "@schema"
import { addHours, isBefore } from "date-fns"
import { db, eq } from "void/db"
import { toEvents, usualMoments } from "../src/copies/moments"
import { everyForm } from "../src/copies/webhookSettings"
import { app } from "../src/server/app.server"
import { sendAnswer } from "../src/server/responses.server"
import { replyWith } from "./receiver"
import { goTo, opening, sampleForm } from "./samples"
import { getRequest } from "./standIns/startServer"
import { workDone } from "./standIns/void"

type NewApp = Parameters<typeof app.api.webhooks.create>[0]
type SampleForm = Parameters<typeof sampleForm>[0]

export const jobBoard = { description: "Café job board", url: "https://jobs.harborrepair.example/new-item" }

/** Sends what people answer on a form to another app, from the moment the clock shows. */
export async function addApp(details: Partial<NewApp> = {}, slug: SampleForm = "whats-broken") {
  const { id: formId, orgId } = await sampleForm(slug)
  const { destination, secret } = await app.api.webhooks.create({
    ...jobBoard,
    events: toEvents(usualMoments, false),
    metadata: { form: formId },
    ...details,
    orgId
  } as NewApp)
  return { appId: destination.id, formId, secret: secret?.value }
}

/** What's wrong with everything that people bring here, which the examples in tests don't have. */
const wrong = "It just stopped one day."

/** Someone answers a form. */
async function fillIn(slug: SampleForm, values: Record<string, string[]>): Promise<void> {
  const { id: formId, versionId } = await sampleForm(slug)
  const sent = await sendAnswer(
    { formId, versionId: versionId!, secret: crypto.randomUUID(), values, via: null },
    getRequest()
  )
  if (sent.state !== "sent") {
    throw new Error(`${JSON.stringify(values)} wasn’t taken: ${JSON.stringify(sent)}`)
  }
  await workDone()
}

/** Someone brings this to the café, and says so on “What’s broken?”. */
export const bring = (thing: string, name = "Sam Okafor") =>
  fillIn("whats-broken", {
    q_thing: [thing],
    q_kind: ["o_other"],
    q_wrong: [wrong],
    q_love: ["4"],
    q_name: [name],
    q_email: ["sam@example.com"]
  })

/** Someone wants to hear of the next repair day, and says so on “Tell me about the next one”. */
export const askForNews = (name: string) => fillIn("news", { q_name: [name], q_email: ["lotte@example.com"] })

/** Lets time go by until a moment, with everything that's sent by itself meanwhile. */
export async function passUntil(moment: Date): Promise<void> {
  for (let next = addHours(new Date(), 1); isBefore(next, moment); next = addHours(next, 1)) {
    await goTo(next)
  }
  await goTo(moment)
}

/** The other app gets everything but one bicycle, which it can't save however often it's tried. */
export async function missOne() {
  const added = await addApp()
  replyWith(({ body }) => (body.includes("Red bicycle") && body.includes(wrong) ? 500 : 200))
  await goTo(addHours(opening, 1))
  await bring("Kitchen radio", "Lotte Visser")
  await goTo(addHours(opening, 3))
  await bring("Red bicycle", "Mei Tanaka")
  await passUntil(addHours(opening, 5))
  await bring("Desk lamp", "Hugo Martins")
  await passUntil(addHours(opening, 19))
  await bring("Bear with one ear", "Wendy Marsh")
  await passUntil(addHours(opening, 25))
  return added
}

/** An app for all forms gets answers to two of them, and misses one of each. */
export async function missSomeOfAll() {
  const added = await addApp({ metadata: { form: everyForm }, description: "Repair archive" })
  replyWith(({ body }) => (/Red bicycle|Lotte Visser/.test(body) ? 500 : 200))
  await goTo(addHours(opening, 1))
  await askForNews("Hugo Martins")
  await bring("Kitchen radio")
  await goTo(addHours(opening, 2))
  await askForNews("Lotte Visser")
  await goTo(addHours(opening, 3))
  await bring("Red bicycle", "Mei Tanaka")
  await goTo(addHours(opening, 4))
  return added
}

/** This many answers come in at the same moment, each with only what someone brings. Gives their ids. */
export async function manyComeIn(amount: number): Promise<string[]> {
  const { id: formId, orgId, versionId, draft, lastNumber } = await sampleForm("whats-broken")
  const things = Array.from({ length: amount }, (_, at) => ({ id: `answer-${at + 1}`, title: `Thing ${at + 1}` }))
  for (const [at, { id, title }] of things.entries()) {
    const number = lastNumber + at + 1
    await app.emit(
      "response.created",
      { orgId, form: { id: formId, name: draft.name }, response: { id, title, via: null, answers: [] } },
      {
        batch: [
          db.insert(formResponse).values({ id, formId, versionId: versionId!, number, createdAt: new Date() }),
          db
            .insert(formAnswer)
            .values({ responseId: id, questionId: "q_thing", position: 0, formId, value: title, words: title })
        ]
      }
    )
  }
  await db
    .update(form)
    .set({ lastNumber: lastNumber + amount })
    .where(eq(form.id, formId))
  await workDone()
  return things.map(({ id }) => id)
}

/** What people brought while the other app was down. */
export const missedThings = ["Red bicycle", "Record player", "Doll’s pram", "Blender", "Umbrella", "Sewing machine"]

/** Lets time go by until nothing goes to an app anymore, since it took nothing for days. */
export async function waitUntilPaused(destinationId: string): Promise<void> {
  const isOn = async () => (await app.api.webhooks.get({ destinationId })).destination.status === "enabled"
  // It's paused at the first try after three days, and the later tries of an answer are many hours apart.
  while (await isOn()) {
    await goTo(addHours(new Date(), 1))
  }
}

/** The other app stops working, and three days later nothing goes there anymore. */
export async function pauseApp() {
  const added = await addApp()
  await goTo(addHours(opening, 1))
  await bring("Kitchen radio", "Lotte Visser")
  replyWith(500)
  for (const [at, thing] of missedThings.entries()) {
    await passUntil(addHours(opening, 3 + at * 12))
    await bring(thing)
  }
  await waitUntilPaused(added.appId)
  return added
}

/** The other app says that it isn't there anymore. */
export async function loseApp() {
  const added = await addApp()
  await goTo(addHours(opening, 1))
  replyWith(410)
  await bring("Red bicycle", "Mei Tanaka")
  return added
}
