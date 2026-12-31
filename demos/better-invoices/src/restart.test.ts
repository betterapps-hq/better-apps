// What happens to people's work, and to what never finished, when the server starts again on the same database.
import { readdir } from "node:fs/promises"
import { sql } from "drizzle-orm"
import { beforeEach, expect, it, vi } from "vite-plus/test"
// The first load of the server takes far longer than any test, so it's done before their time starts.
import "./better-apps.server"
import { afterStart } from "./db/seed-approvals.server"

// What that server still had to do would end up in the next one's database.
await Promise.all(afterStart)

let copy = 0
beforeEach(() => {
  // SQLite keeps this database for as long as one of the servers below has it open.
  copy += 1
  vi.stubEnv("DATABASE_FILE", `file:restart-${copy}?mode=memory&cache=shared`)
})

/** Starts the server, with nothing kept from the one before but its database and files. */
async function start() {
  vi.resetModules()
  const { app } = await import("./better-apps.server")
  const { db } = await import("./db/database.server")
  const seed = await import("./db/seed-approvals.server")
  await Promise.all(seed.afterStart)
  const count = async (table: string) => (await db.all<[number]>(sql.raw(`SELECT count(*) FROM "${table}"`)))[0]![0]
  const people = await db.all<[string]>(sql`SELECT id FROM user ORDER BY name`)
  const [ada, alan, grace] = people.map(([userId], index) => ({
    actor: { userId, orgId: "org-studio", roles: [["owner"], ["member"], ["accountant"]][index]! }
  }))
  return { app, db, count, ada: ada!, alan: alan!, grace: grace! }
}

const samples = [
  "user",
  "invoice",
  "organization",
  "member",
  "invoice_line",
  "invoice_event",
  "btap_comments_thread",
  "btap_comments_comment",
  "btap_workflows_run"
]

it("adds the sample data once, and keeps what people changed since", async () => {
  const first = await start()
  const counts = await Promise.all(samples.map(first.count))
  await first.db.run(sql`UPDATE invoice SET status = 'paid' WHERE id = 'inv-1009'`)

  const second = await start()

  expect(await Promise.all(samples.map(second.count))).toEqual(counts)
  expect(counts.slice(0, 4)).toEqual([3, 19, 2, 4])
  expect(await second.db.all(sql`SELECT status FROM invoice WHERE id = 'inv-1009'`)).toEqual([["paid"]])
})

it("dates the sample invoices around the day of the first start", async () => {
  vi.setSystemTime("2027-01-15T09:30:00Z")

  const { db } = await start()

  // 70 days after the day they're written for, on which INV-1014 was issued and INV-1003 was 5 days late.
  expect(await db.all(sql`SELECT issued_on FROM invoice WHERE id = 'inv-1014'`)).toEqual([["2027-01-15"]])
  expect(await db.all(sql`SELECT due_on FROM invoice WHERE id = 'inv-1003'`)).toEqual([["2027-01-10"]])
})

it("has nothing on a timeline that's later than now, however early the first start is", async () => {
  vi.setSystemTime("2026-11-06T00:30:00Z")

  const { db } = await start()

  const [latest] = await db.all<[number]>(sql`SELECT max(created_at) FROM invoice_event`)
  expect(new Date(latest![0])).toEqual(new Date("2026-11-05T23:30:00Z"))
})

it("puts a custom domain's records back, so its next checks still find it", async () => {
  const first = await start()
  const { domain } = await first.app.api.domains.add({ kind: "custom", hostname: "go.acme.com" }, first.ada)

  const second = await start()
  await second.app.api.domains.check({ domainId: domain.id }, second.ada)
  // Each check waits a while after the one before.
  vi.setSystemTime("2026-11-06T12:05:00Z")
  const checked = await second.app.api.domains.check({ domainId: domain.id }, second.ada)

  expect(checked.domain.status).toBe("active")
})

it("deletes every upload that never finished, once they're old", async () => {
  const first = await start()
  const upload = async (who: typeof first.ada) =>
    first.app.api.attachments.createUpload(
      { subjectType: "invoice", subjectId: "inv-1009", name: "a.txt", contentType: "text/plain", size: 4 },
      who
    )
  // One more than are deleted at a time. Nobody can have more than 50 on their way.
  const everyone = [first.ada, first.alan, first.grace]
  for (let count = 0; count < 101; count += 1) {
    await upload(everyone[count % 3]!)
  }
  vi.setSystemTime("2026-11-09T12:00:00Z")
  await upload(first.ada)
  expect(await first.count("btap_attachments_file")).toBe(102)

  const second = await start()

  expect(await second.count("btap_attachments_file")).toBe(1)
  expect(await readdir(process.env.FILES_FOLDER!)).toEqual([])
})

it("checks a new domain by itself while it runs, until it's ready", async () => {
  vi.useFakeTimers({ now: Date.now(), toFake: ["Date", "setInterval", "clearInterval"] })
  const { app, ada } = await start()
  const { domain } = await app.api.domains.add({ kind: "custom", hostname: "go.acme.com" }, ada)
  expect(domain.status).toBe("pending")

  await vi.advanceTimersByTimeAsync(30 * 60_000)

  expect((await app.api.domains.get({ domainId: domain.id }, ada)).domain.status).toBe("active")
})
