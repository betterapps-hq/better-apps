import { demoSeed, form, formResponse, organization, user } from "@schema"
import { expect, it } from "vite-plus/test"
import { db } from "void/db"
import { opening } from "../../test/samples"
import { workDone } from "../../test/standIns/void"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

/** Starts the app again, which looks for the samples once more. */
async function restart() {
  const again = `./demo.server.ts?again=${crypto.randomUUID()}`
  return (await import(/* @vite-ignore */ again)) as typeof import("./demo.server")
}

const counts = async () => ({
  organizations: await db.$count(organization),
  people: await db.$count(user),
  forms: await db.$count(form),
  answers: await db.$count(formResponse)
})

it("adds the samples once", async () => {
  const before = await counts()
  const { demoReady } = await restart()
  await demoReady()
  expect(await counts()).toEqual(before)
})

it("starts over when it was stopped halfway", async () => {
  const before = await counts()
  await db.update(demoSeed).set({ finishedAt: null, aliveAt: new Date(opening.getTime() - 60_000) })
  const { demoReady } = await restart()
  await demoReady()
  await workDone()
  expect(await counts()).toEqual(before)
})

it("waits for whoever is adding them", async () => {
  await db.update(demoSeed).set({ finishedAt: null, aliveAt: opening })
  const { demoReady } = await restart()
  const isAdded = async () => (await db.select().from(demoSeed))[0]?.finishedAt !== null
  const waiting = demoReady().then(isAdded)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await isAdded()).toBe(false)
  await db.update(demoSeed).set({ finishedAt: opening })
  expect(await waiting).toBe(true)
})
