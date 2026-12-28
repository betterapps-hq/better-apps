import type { DatabaseAdapter } from "better-apps"
import { readOwner } from "./access.js"
import { checkCount } from "./checkCount.js"
import type { Config } from "./config.js"
import { readConnectionId } from "./connections.js"
import type { Context } from "./context.js"
import { toDestination, toSubscriptionWrite } from "./destinations.js"
import { refuseInput } from "./errors.js"
import { checkEvents } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { checkMetadata } from "./metadata.js"
import type { NewWebhookSecret, WebhookDestination } from "./records.js"
import { connectionModel, destinationModel, secretModel, type DestinationRow } from "./schema.js"
import { makeSecret } from "./secrets.js"
import { findUrlProblem } from "./url.js"
import { is } from "./where.js"

/** Refuses an address that requests can't go to, and that of a connection, which would send events round in circles. */
export async function checkUrl({ allowLocal }: Config, db: DatabaseAdapter, url: string): Promise<void> {
  const problem = findUrlProblem(url, { allowLocal })
  if (problem) {
    refuseInput(problem, ["url"])
  }
  const connectionId = readConnectionId(url)
  if (connectionId !== null && (await db.findOne({ model: connectionModel, where: [is("id", connectionId)] }))) {
    refuseInput("This is an address where this app gets webhooks itself. Use one of another system.", ["url"])
  }
}

export async function createDestination(
  config: Config,
  context: Context,
  { url, events, description, metadata, ...whose }: Parsed<"create">
): Promise<{ destination: WebhookDestination; secret: NewWebhookSecret }> {
  const { db, author, now, emit } = context
  const owner = await readOwner(config, context, whose)
  await checkUrl(config, db, url)
  checkEvents(config, context, events)
  const kept = await checkMetadata(config.metadata, metadata)
  if (!owner.allOrgs) {
    const where = [is("orgId", owner.orgId), is("allOrgs", false)]
    await checkCount(db, config, { model: destinationModel, where, name: "destination" })
  }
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
    toSubscriptionWrite(row.id, events),
    { type: "create", model: secretModel, data: secret.row }
  ])
  return { destination, secret: secret.shown }
}
