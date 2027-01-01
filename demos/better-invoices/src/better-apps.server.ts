import { drizzleAdapter } from "@better-apps/database-drizzle"
import { createStartBindings } from "@better-apps/tanstack-start"
import { createBetterApps, type BetterApp, type BetterAppsFeature } from "better-apps"
import { appEvents } from "./app-events"
import { hosted } from "./app-url"
import { organization } from "./db/auth-schema"
import { db } from "./db/database.server"
import { seedApprovals } from "./db/seed-approvals.server"
import { seedComments } from "./db/seed-comments.server"
import { seedEvents } from "./db/seed-events.server"
import { deliverEveryMinute, keepWorking } from "./event-delivery.server"
import { on } from "./event-handlers"
import { features, linkHosts, publishDemoRecords, subjects } from "./features"
import { identity } from "./identity.server"

// Bind each deployment to Start before combining the two types. The hosted app also serves presence.
function bind<Features extends readonly BetterAppsFeature[]>(app: BetterApp<Features, typeof appEvents>) {
  const bindings = createStartBindings(app, { waitUntil: () => keepWorking })
  return { app, bindings }
}

const bound = hosted
  ? bind(
      createBetterApps({
        ...(import.meta.env?.MODE === "aws" ? await import("../aws.config") : await import("../azure.config"))
          .deployment,
        identity,
        on: { workflows: on.workflows }
      })
    )
  : bind(
      createBetterApps({
        database: drizzleAdapter(db, { provider: "sqlite" }),
        identity,
        subjects,
        features,
        events: appEvents,
        on
      })
    )

export const app = bound.app
export const { api, handlers, client } = bound.bindings

// Short links open on organizations' domains, which the domains feature knows.
linkHosts.connect(app.api.domains)

if (!hosted) {
  deliverEveryMinute(async () => app.deliverEvents({ waitUntil: keepWorking }))
}

// Adds the sample history, conversations and approvals on the first start, through the features, as the demo people.
if (!hosted || process.argv[2] === "serve") {
  await seedEvents()
  await seedComments(app)
  await seedApprovals(app)
}

// Removes uploads that never finished and comment drafts that were never posted, a page at a time. A Worker would
// sweep from a scheduled handler instead.
if (!hosted) {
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
}
