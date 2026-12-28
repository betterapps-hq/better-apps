import type { DatabaseAdapter } from "better-apps"
import { notFound, requireDestination } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { readDestination } from "./destinations.js"
import { WebhooksError } from "./errors.js"
import { usuallyKeptHours, type Parsed } from "./inputs.js"
import type { NewWebhookSecret, WebhookSecret } from "./records.js"
import { secretModel, type SecretRow } from "./schema.js"
import { createSecret } from "./signature.js"
import { after, hourMs } from "./times.js"
import { is, isEmptyOrAfter, isIn, isUntil } from "./where.js"

/** The most secrets that count for a destination at the same time. */
export const mostSecrets = 5

/** The secrets that count now for some destinations, first the newest, which never runs out. */
export async function readSecrets(db: DatabaseAdapter, destinationIds: readonly string[]): Promise<SecretRow[]> {
  const rows = await db.findMany<SecretRow>({
    model: secretModel,
    where: [isIn("destinationId", destinationIds), isEmptyOrAfter("expiresAt", new Date())]
  })
  // When two people rotate at once, the one that's saved last ends the other, whichever was made first. A database can
  // also save both without either seeing the other, and then the time decides.
  return rows.sort(
    (one, other) =>
      Number(one.expiresAt !== null) - Number(other.expiresAt !== null) ||
      other.createdAt.getTime() - one.createdAt.getTime() ||
      (one.id < other.id ? -1 : 1)
  )
}

/** Makes a secret for a destination: the row to save, and what's shown once. */
export async function makeSecret(
  config: Config,
  destinationId: string
): Promise<{ row: SecretRow; shown: NewWebhookSecret }> {
  const value = createSecret()
  const encryptedSecret = await config.keyring.encrypt(destinationId, value)
  const row = { id: crypto.randomUUID(), destinationId, encryptedSecret, createdAt: new Date(), expiresAt: null }
  return { row, shown: { ...toSecret(row), value } }
}

const toSecret = ({ id, destinationId, createdAt, expiresAt }: SecretRow): WebhookSecret => ({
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
  return { secrets: (await readSecrets(context.db, [id])).map(toSecret) }
}

export async function rotateSecret(
  config: Config,
  context: Context,
  { destinationId, keepPreviousHours = usuallyKeptHours }: Parsed<"rotateSecret">
): Promise<{ secret: NewWebhookSecret }> {
  const { db, emit } = context
  const destinationRow = await requireDestination(config, context, destinationId)
  if (keepPreviousHours > 0 && (await readSecrets(db, [destinationId])).length >= mostSecrets) {
    throw new WebhooksError(
      "LIMIT_EXCEEDED",
      `A destination can have ${mostSecrets} secrets at a time. Remove an earlier one, or set \`keepPreviousHours\` to 0.`
    )
  }
  const destination = await readDestination(db, destinationRow)
  const { row, shown } = await makeSecret(config, destinationId)
  const ofDestination = is("destinationId", destinationId)
  const until = after(row.createdAt, keepPreviousHours * hourMs)
  emit("secret.rotated", { destination, secretId: row.id })
  await db.batch([
    {
      type: "updateMany",
      model: secretModel,
      where: [ofDestination, isEmptyOrAfter("expiresAt", until)],
      update: { expiresAt: until }
    },
    // What has run out is of no use to anyone but a thief.
    { type: "deleteMany", model: secretModel, where: [ofDestination, isUntil("expiresAt", row.createdAt)] },
    { type: "create", model: secretModel, data: row }
  ])
  return { secret: shown }
}

/** Reads the secrets of a destination, and which of them a call is about. */
async function requireSecret(config: Config, context: Context, { destinationId, secretId }: Parsed<"secret">) {
  const destinationRow = await requireDestination(config, context, destinationId)
  const secrets = await readSecrets(context.db, [destinationId])
  const secret = secrets.find(({ id }) => id === secretId)
  if (!secret) {
    throw notFound("secret")
  }
  return { destinationRow, secret, isNewest: secret === secrets[0] }
}

export async function getSecret(
  config: Config,
  context: Context,
  input: Parsed<"secret">
): Promise<{ secret: WebhookSecret }> {
  const { secret } = await requireSecret(config, context, input)
  return { secret: toSecret(secret) }
}

export async function removeSecret(config: Config, context: Context, input: Parsed<"secret">): Promise<void> {
  const { destinationRow, secret, isNewest } = await requireSecret(config, context, input)
  if (isNewest) {
    throw new WebhooksError(
      "CONFLICT",
      "This is the newest secret, so nothing would be signed without it. Use `rotateSecret` to replace it."
    )
  }
  const destination = await readDestination(context.db, destinationRow)
  context.emit("secret.removed", { destination, secretId: secret.id })
  // Of two people who remove it at the same moment, one does, and the app hears it once.
  await context.db.batchWith({
    queries: [],
    operations: [
      { type: "deleteMany", model: secretModel, where: [is("id", secret.id), is("destinationId", destinationRow.id)] }
    ]
  })
}
