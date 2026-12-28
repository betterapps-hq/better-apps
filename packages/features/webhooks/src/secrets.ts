import { requireDestination } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { readDestination } from "./destinations.js"
import { WebhooksError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import type { NewWebhookSecret, WebhookSecret } from "./records.js"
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

/** Makes a secret for a destination: the row to save, and what's shown once. */
export async function makeSecret(
  config: Config,
  destinationId: string
): Promise<{ row: SecretRow; shown: NewWebhookSecret }> {
  const value = createSecret()
  const row = await toSecretRow(config, "destinationId", destinationId, value)
  return { row, shown: { ...toSecret(destinationId, row), value } }
}

const toSecret = (destinationId: string, { id, createdAt, expiresAt }: SecretRow): WebhookSecret => ({
  id,
  destinationId,
  createdAt,
  expiresAt
})

export async function listSecrets(
  config: Config,
  context: Context,
  { destinationId }: Parsed<"destination">
): Promise<{ secrets: WebhookSecret[] }> {
  const { id } = await requireDestination(config, context, destinationId)
  const rows = await readSecrets(context.db, "destinationId", [id])
  return { secrets: rows.map((row) => toSecret(id, row)) }
}

export async function rotateSecret(
  config: Config,
  context: Context,
  { destinationId, keepPreviousHours }: Parsed<"rotateSecret">
): Promise<{ secret: NewWebhookSecret }> {
  const { db, emit } = context
  const destinationRow = await requireDestination(config, context, destinationId)
  if (destinationRow.queue) {
    throw new WebhooksError("CONFLICT", "A queue has no secret, since only its owner lets anyone write to it.")
  }
  await checkSecretCount(db, "destinationId", destinationId, keepPreviousHours)
  const destination = await readDestination(db, destinationRow)
  const { row, shown } = await makeSecret(config, destinationId)
  emit("secret.rotated", { destination, secretId: row.id })
  await db.batch(toReplaceWrites("destinationId", row, keepPreviousHours))
  return { secret: shown }
}

export async function getSecret(
  config: Config,
  context: Context,
  { destinationId, secretId }: Parsed<"secret">
): Promise<{ secret: WebhookSecret }> {
  await requireDestination(config, context, destinationId)
  const { secret } = await requireSecret(context.db, "destinationId", destinationId, secretId)
  return { secret: toSecret(destinationId, secret) }
}

export async function removeSecret(
  config: Config,
  context: Context,
  { destinationId, secretId }: Parsed<"secret">
): Promise<void> {
  const { db, emit } = context
  const destinationRow = await requireDestination(config, context, destinationId)
  const { secret, isNewest } = await requireSecret(db, "destinationId", destinationId, secretId)
  if (isNewest) {
    throw new WebhooksError(
      "CONFLICT",
      "This is the newest secret, so nothing would be signed without it. Make a new one first."
    )
  }
  emit("secret.removed", { destination: await readDestination(db, destinationRow), secretId })
  // Of two people who remove it at the same moment, one does, and the app hears it once.
  await db.batchWith({ queries: [], operations: [toSecretRemoval(secret)] })
}
