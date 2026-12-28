// What a customer's system signs with: choosing it, and replacing it without a gap.
import { notFound, requireConnection } from "./access.js"
import type { Config } from "./config.js"
import { readConnection, toConnection, toConnectionChange } from "./connections.js"
import type { Context } from "./context.js"
import { refuseInput, WebhooksError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import type { NewWebhookConnectionSecret, WebhookConnectionSecret } from "./records.js"
import type { Source } from "./resolveSources.js"
import type { SecretRow } from "./schema.js"
import { createSecret } from "./signature.js"
import {
  checkSecretCount,
  readSecrets,
  requireSecret,
  toReplaceWrites,
  toSecretRemoval,
  toSecretRow
} from "./storedSecrets.js"

/** The secret somebody pasted, or a new one for a sender that asks for it. `null` while the sender has to show one. */
export function chooseSecret({ isSecret, secretFrom }: Source, given: string | undefined): string | null {
  if (given === undefined) {
    return secretFrom === "app" ? createSecret() : null
  }
  return isSecret(given)
    ? given
    : refuseInput("This can't be the secret that the sender shows. Copy all of it again.", ["secret"])
}

export const toConnectionSecret = (
  connectionId: string,
  { id, createdAt, expiresAt }: SecretRow
): WebhookConnectionSecret => ({ id, connectionId, createdAt, expiresAt })

export async function listConnectionSecrets(
  config: Config,
  context: Context,
  { connectionId }: Parsed<"connection">
): Promise<{ secrets: WebhookConnectionSecret[] }> {
  const { id } = await requireConnection(config, context, connectionId)
  const rows = await readSecrets(context.db, "connectionId", [id])
  return { secrets: rows.map((row) => toConnectionSecret(id, row)) }
}

export async function addConnectionSecret(
  config: Config,
  context: Context,
  { connectionId, secret: given, keepPreviousHours }: Parsed<"addConnectionSecret">
): Promise<{ secret: NewWebhookConnectionSecret }> {
  const { db, emit, now } = context
  const row = await requireConnection(config, context, connectionId)
  const source = config.sources.get(row.source)
  if (!source?.hasConnections) {
    throw new WebhooksError("NOT_FOUND", "This source is no longer in the app, so nothing can come in from it.")
  }
  const value = chooseSecret(source, given) ?? refuseInput("Paste the secret that the sender shows.", ["secret"])
  await checkSecretCount(db, "connectionId", connectionId, keepPreviousHours)
  const secret = await toSecretRow(config, "connectionId", connectionId, value)
  // What was refused before says nothing about the new one, so the next refusal shows right away.
  const update = { lastRefusedAt: null, lastRefusal: null, updatedAt: now }
  emit("connection.updated", { connection: toConnection(config, { ...row, ...update }, true), changed: ["secret"] })
  const isAdded = await db.batchWith({
    queries: [],
    operations: [toConnectionChange(row, update), ...toReplaceWrites("connectionId", secret, keepPreviousHours)]
  })
  if (!isAdded) {
    throw notFound("connection")
  }
  return { secret: { ...toConnectionSecret(connectionId, secret), value } }
}

export async function getConnectionSecret(
  config: Config,
  context: Context,
  { connectionId, secretId }: Parsed<"connectionSecret">
): Promise<{ secret: WebhookConnectionSecret }> {
  await requireConnection(config, context, connectionId)
  const { secret } = await requireSecret(context.db, "connectionId", connectionId, secretId)
  return { secret: toConnectionSecret(connectionId, secret) }
}

export async function removeConnectionSecret(
  config: Config,
  context: Context,
  { connectionId, secretId }: Parsed<"connectionSecret">
): Promise<void> {
  const { db, emit, now } = context
  const row = await requireConnection(config, context, connectionId)
  const { secret, isNewest } = await requireSecret(db, "connectionId", connectionId, secretId)
  if (isNewest) {
    throw new WebhooksError(
      "CONFLICT",
      "This is the newest secret, so everything would be refused without it. Add a new one first."
    )
  }
  const connection = await readConnection(config, db, { ...row, updatedAt: now })
  emit("connection.updated", { connection, changed: ["secret"] })
  // Of two people who remove it at the same moment, one does, and the app hears it once.
  await db.batchWith({
    queries: [],
    operations: [toSecretRemoval(secret), toConnectionChange(row, { updatedAt: now })]
  })
}
