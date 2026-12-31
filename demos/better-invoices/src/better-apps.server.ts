import { drizzleAdapter } from "@better-apps/database-drizzle"
import { createStartBindings } from "@better-apps/tanstack-start"
import { createBetterApps } from "better-apps"
import { appEvents } from "./app-events"
import { organization } from "./db/auth-schema"
import { db } from "./db/database.server"
import { seedApprovals } from "./db/seed-approvals.server"
import { seedComments } from "./db/seed-comments.server"
import { seedEvents } from "./db/seed-events.server"
import { deliverEveryMinute, keepWorking } from "./event-delivery.server"
import { on } from "./event-handlers"
import { features, linkHosts, publishDemoRecords, subjects } from "./features"
import { identity } from "./identity.server"

/** The app's features on its SQLite database. */
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  subjects,
  features,
  events: appEvents,
  on
})

// Short links open on organizations' domains, which the domains feature knows.
linkHosts.connect(app.api.domains)

// Nobody waits for what an answer sets off, such as webhooks. A Worker would pass its own waitUntil here.
export const { api, handlers, client } = createStartBindings(app, { waitUntil: () => keepWorking })

deliverEveryMinute(async () => app.deliverEvents({ waitUntil: keepWorking }))

// Adds the sample history, conversations and approvals on the first start, through the features, as the demo people.
await seedEvents()
await seedComments(app)
await seedApprovals(app)

// Removes uploads that never finished and comment drafts that were never posted, a page at a time. A Worker would
// sweep from a scheduled handler instead.
let swept = await app.api.attachments.sweep()
while (!swept.done) {
  swept = await app.api.attachments.sweep()
}

// The local DNS forgets the demo's records on restart, so the custom domains' records go back in.
for (const { id: orgId } of await db.select({ id: organization.id }).from(organization)) {
  for (const domain of (await app.api.domains.list({ orgId })).domains) {
    publishDemoRecords(domain.records)
  }
}
