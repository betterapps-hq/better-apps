// Listing, adding and changing the systems that customers connect.
import { notFound, readOrg, requireConnection } from "./access.js"
import type { ConnectionPage } from "./calls.js"
import { checkCount } from "./checkCount.js"
import type { Config } from "./config.js"
import { readConnection, toConnection, toConnectionChange, toConnections } from "./connections.js"
import { chooseSecret, toConnectionSecret } from "./connectionSecrets.js"
import type { Context } from "./context.js"
import { toPage, toPageQuery } from "./cursor.js"
import { refuseInput } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { pageSize } from "./limits.js"
import type { NewWebhookConnectionSecret, WebhookConnection } from "./records.js"
import type { Source } from "./resolveSources.js"
import { connectionModel, secretModel, type ConnectionRow } from "./schema.js"
import { toSecretRow } from "./storedSecrets.js"
import { is } from "./where.js"

export async function listConnections(
  config: Config,
  context: Context,
  { orgId: asked, direction = "asc", cursor, limit = pageSize }: NonNullable<Parsed<"listConnections">> = {}
): Promise<ConnectionPage> {
  const { db } = context
  const orgId = await readOrg(config, context, asked)
  const rows = await db.findMany<ConnectionRow>({
    model: connectionModel,
    where: [is("orgId", orgId), is("removedAt", null)],
    ...toPageQuery("createdAt", { direction, cursor, limit })
  })
  const { page, cursor: next } = toPage("createdAt", rows, limit)
  return { connections: await toConnections(config, db, page), cursor: next }
}

/** A source that customers can connect. */
function requireConnectable({ sources }: Config, name: string): Source {
  const source = sources.get(name)
  return source?.hasConnections
    ? source
    : refuseInput("Choose a source that can be connected. `listSources` has their names.", ["source"])
}

export async function createConnection(
  config: Config,
  context: Context,
  { source: name, description, secret: given, orgId: asked }: Parsed<"createConnection">
): Promise<{ connection: WebhookConnection; secret: NewWebhookConnectionSecret | null }> {
  const { db, author, now, emit } = context
  const orgId = await readOrg(config, context, asked)
  const value = chooseSecret(requireConnectable(config, name), given)
  await checkCount(db, config, { model: connectionModel, where: [is("orgId", orgId)], name: "connection" })
  const row: ConnectionRow = {
    // It's a part of the address, and nobody can guess it.
    id: crypto.randomUUID(),
    source: name,
    orgId,
    description: description ?? null,
    lastReceivedAt: null,
    lastRefusedAt: null,
    lastRefusal: null,
    limitedUntil: null,
    // Server code that makes one for somebody names them as the author.
    createdBy: author?.type === "user" ? author.userId : null,
    createdAt: now,
    updatedAt: now,
    removedAt: null
  }
  const secret = value === null ? null : { value, row: await toSecretRow(config, "connectionId", row.id, value) }
  const connection = toConnection(config, row, secret !== null)
  emit("connection.created", { connection })
  await db.batch([
    { type: "create", model: connectionModel, data: row },
    ...(secret ? [{ type: "create", model: secretModel, data: secret.row } as const] : [])
  ])
  return { connection, secret: secret && { ...toConnectionSecret(row.id, secret.row), value: secret.value } }
}

export async function getConnection(
  config: Config,
  context: Context,
  { connectionId }: Parsed<"connection">
): Promise<{ connection: WebhookConnection }> {
  const row = await requireConnection(config, context, connectionId)
  return { connection: await readConnection(config, context.db, row) }
}

export async function updateConnection(
  config: Config,
  context: Context,
  { connectionId, description }: Parsed<"updateConnection">
): Promise<{ connection: WebhookConnection }> {
  const { db, emit, now } = context
  const row = await requireConnection(config, context, connectionId)
  if (description === row.description) {
    return { connection: await readConnection(config, db, row) }
  }
  const update = { description, updatedAt: now }
  const connection = await readConnection(config, db, { ...row, ...update })
  emit("connection.updated", { connection, changed: ["description"] })
  if (!(await db.batchWith({ queries: [], operations: [toConnectionChange(row, update)] }))) {
    // Somebody removed it at the same moment.
    throw notFound("connection")
  }
  return { connection }
}
