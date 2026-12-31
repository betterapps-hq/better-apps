// The timed jobs, run the way Void runs them.
import { mentionToken } from "@better-apps/mentions"
import { btapAttachmentsFile } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db } from "void/db"
import deliverEvents, { cron as deliverCron } from "../../crons/deliver-events"
import sweepFiles, { cron as sweepCron } from "../../crons/sweep-files"
import { clientOf, commentOn } from "../../test/client"
import { hour, minute } from "../../test/clock"
import { addPage } from "../../test/openDay"
import { setUpOpenDay } from "../../test/setUpOpenDay"
import { finishWork } from "../../test/site"

const day = setUpOpenDay()

const run = async (job: typeof deliverEvents) => job({} as never, {} as never, {} as never)

const mentionsOf = async (person: Parameters<typeof clientOf>[0]) =>
  (await clientOf(person).mentions.listMentions()).mentions.map(({ excerpt }) => excerpt)

it("tells someone they were mentioned when that didn't work the first time", async () => {
  await addPage({ id: "open-day-plan" })
  const { sqlite } = day.site.database
  sqlite.exec("ALTER TABLE btap_mentions_mention RENAME TO unreachable")
  const body = `Ask ${mentionToken(day.grace.id)}.`
  await commentOn(day.ada, "open-day-plan", "Doors at ten", body)
  await finishWork()
  sqlite.exec("ALTER TABLE unreachable RENAME TO btap_mentions_mention")
  expect(await mentionsOf(day.grace)).toEqual([])

  vi.setSystemTime(Date.now() + 5 * minute)
  await run(deliverEvents)

  expect(await mentionsOf(day.grace)).toEqual([body])
})

const filesLeft = async () =>
  (await db.select({ name: btapAttachmentsFile.name }).from(btapAttachmentsFile)).map(({ name }) => name)

/** Starts to upload a file, and never sends it. */
const startUpload = async (name: string) =>
  clientOf(day.alan).attachments.createUpload({
    name,
    contentType: "application/pdf",
    size: 100,
    subjectType: "comments.comment"
  })

it("removes uploads that never finished once nobody can finish them", async () => {
  await startUpload("yesterday.pdf")
  vi.setSystemTime(Date.now() + 24 * hour)
  await startUpload("today.pdf")

  await run(sweepFiles)

  expect(await filesLeft()).toEqual(["today.pdf"])
})

it("removes at most 300 uploads in one run, and the rest in the next", async () => {
  await startUpload("scan.pdf")
  const [row] = await db.select().from(btapAttachmentsFile)
  if (!row) {
    throw new Error("The upload didn’t start.")
  }
  // One at a time, since D1 takes 100 values in a statement.
  for (let count = 1; count <= 300; count += 1) {
    const copy = { ...row, id: `scan-${count}`, storageKey: `${row.storageKey}-${count}` }
    await db.insert(btapAttachmentsFile).values(copy)
  }
  vi.setSystemTime(Date.now() + 48 * hour)

  await run(sweepFiles)
  expect(await filesLeft()).toHaveLength(1)

  await run(sweepFiles)
  expect(await filesLeft()).toEqual([])
})

it("runs events every minute and files every quarter of an hour", () => {
  expect([deliverCron, sweepCron]).toEqual(["* * * * *", "*/15 * * * *"])
})
