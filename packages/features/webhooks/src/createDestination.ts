import type { DatabaseAdapter } from "better-apps"
import { readOwner, type Owner } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toDestination } from "./destinations.js"
import { refuseInput, WebhooksError } from "./errors.js"
import { checkEvents } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { checkMetadata } from "./metadata.js"
import type { NewWebhookSecret, WebhookDestination } from "./records.js"
import { destinationModel, secretModel, subscriptionModel, type DestinationRow } from "./schema.js"
import { makeSecret } from "./secrets.js"
import { findUrlProblem } from "./url.js"
import { is } from "./where.js"

/** Refuses an address that requests can't go to. */
export function checkUrl({ allowLocal }: Config, url: string): void {
  const problem = findUrlProblem(url, { allowLocal })
  if (problem) {
    refuseInput(problem, ["url"])
  }
}

/** Refuses one more than an organization can have. Two that are added at the same moment can both get through. */
async function checkCount(db: DatabaseAdapter, { maxPerOrg }: Config, { orgId, allOrgs }: Owner): Promise<void> {
  if (allOrgs) {
    return
  }
  const count = await db.count({
    model: destinationModel,
    where: [is("orgId", orgId), is("allOrgs", false), is("removedAt", null)]
  })
  if (count >= maxPerOrg) {
    throw new WebhooksError(
      "LIMIT_EXCEEDED",
      `An organization can have up to ${maxPerOrg} webhook ${maxPerOrg === 1 ? "destination" : "destinations"}. Remove one to add another.`
    )
  }
}

export async function createDestination(
  config: Config,
  context: Context,
  { url, events, description, metadata, ...whose }: Parsed<"create">
): Promise<{ destination: WebhookDestination; secret: NewWebhookSecret }> {
  const { db, author, now, emit } = context
  const owner = await readOwner(config, context, whose)
  checkUrl(config, url)
  checkEvents(config, context, events)
  const kept = await checkMetadata(config.metadata, metadata)
  await checkCount(db, config, owner)
  const row: DestinationRow = {
    id: crypto.randomUUID(),
    ...owner,
    url,
    description: description ?? null,
    metadata: kept,
    status: "enabled",
    statusReason: null,
    failingSince: null,
    warnedAt: null,
    nextSendTime: null,
    // Server code that makes one for somebody names them as the author.
    createdBy: author?.type === "user" ? author.userId : null,
    createdAt: now,
    updatedAt: now,
    removedAt: null
  }
  const secret = await makeSecret(config, row.id)
  const destination = toDestination(row, events)
  emit("destination.created", { destination })
  await db.batch([
    { type: "create", model: destinationModel, data: row },
    {
      type: "createMany",
      model: subscriptionModel,
      data: events.map((eventType) => ({ id: crypto.randomUUID(), destinationId: row.id, eventType }))
    },
    { type: "create", model: secretModel, data: secret.row }
  ])
  return { destination, secret: secret.shown }
}
