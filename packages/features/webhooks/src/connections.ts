import type { DatabaseAdapter, WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import type { WebhookConnection } from "./records.js"
import { connectionModel, secretModel, type ConnectionRow, type SecretRow } from "./schema.js"
import { is, isIn } from "./where.js"

/** Where a connection's sender posts to, under the app's origin. */
export const toConnectionPath = ({ path }: Pick<Config, "path">, id: string): string =>
  `${path}/connections/${id}/received-events`

/** Reads the id of a connection from an address like that, on any host, since an app can have several. */
export function readConnectionId(url: string): string | null {
  const [, id] = /\/connections\/([^/]+)\/received-events\/?$/.exec(new URL(url).pathname) ?? []
  try {
    return id === undefined ? null : decodeURIComponent(id)
  } catch {
    return null
  }
}

/** A connection as callers and the app see it. Each field is named here, so one that's added later stays inside. */
export const toConnection = (config: Config, row: ConnectionRow, hasSecret: boolean): WebhookConnection => ({
  id: row.id,
  orgId: row.orgId,
  source: row.source,
  path: toConnectionPath(config, row.id),
  description: row.description,
  hasSecret,
  lastReceivedAt: row.lastReceivedAt,
  lastRefusedAt: row.lastRefusedAt,
  lastRefusal: row.lastRefusal,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
})

/** Connections with whether each has a secret. The newest never runs out, so one that had any has one. */
export async function toConnections(
  config: Config,
  db: DatabaseAdapter,
  rows: readonly ConnectionRow[]
): Promise<WebhookConnection[]> {
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map(({ id }) => id)
  const secrets = await db.findMany<Pick<SecretRow, "connectionId">>({
    model: secretModel,
    where: [isIn("connectionId", ids), is("expiresAt", null)],
    select: ["connectionId"]
  })
  const withSecret = new Set(secrets.map(({ connectionId }) => connectionId))
  return rows.map((row) => toConnection(config, row, withSecret.has(row.id)))
}

/** Changes a connection, unless it was removed. As the first write of some, it has the others wait for that too. */
export const toConnectionChange = ({ id }: ConnectionRow, update: Partial<ConnectionRow>): WriteOperation => ({
  type: "updateMany",
  model: connectionModel,
  where: [is("id", id), is("removedAt", null)],
  update
})

export async function readConnection(
  config: Config,
  db: DatabaseAdapter,
  row: ConnectionRow
): Promise<WebhookConnection> {
  const [connection] = await toConnections(config, db, [row])
  return connection!
}
