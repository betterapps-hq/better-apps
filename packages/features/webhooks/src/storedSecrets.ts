// What the secrets of destinations and connections have in common: storing them, and replacing them without a gap.
import type { DatabaseAdapter, WriteOperation } from "better-apps"
import { notFound } from "./access.js"
import type { Config } from "./config.js"
import { WebhooksError } from "./errors.js"
import { usuallyKeptHours } from "./inputs.js"
import { secretModel, type SecretRow } from "./schema.js"
import { after, hourMs } from "./times.js"
import { is, isEmptyOrAfter, isIn, isUntil } from "./where.js"

/** The most secrets that count at the same time for a destination, and for a connection. */
export const mostSecrets = 5

/** Whose a secret is, by the column that says so. */
export type SecretOwner = "destinationId" | "connectionId"

/** The secrets that count now for some destinations or connections, first the newest, which never runs out. */
export async function readSecrets(
  db: DatabaseAdapter,
  owner: SecretOwner,
  ids: readonly string[]
): Promise<SecretRow[]> {
  const rows = await db.findMany<SecretRow>({
    model: secretModel,
    where: [isIn(owner, ids), isEmptyOrAfter("expiresAt", new Date())]
  })
  // When two people replace one at once, the one that's saved last ends the other, whichever was made first. A database
  // can also save both without either seeing the other, and then the time decides.
  return rows.sort(
    (one, other) =>
      Number(one.expiresAt !== null) - Number(other.expiresAt !== null) ||
      other.createdAt.getTime() - one.createdAt.getTime() ||
      (one.id < other.id ? -1 : 1)
  )
}

/** Encrypts a secret for its owner. */
export const toSecretRow = async (
  { keyring }: Config,
  owner: SecretOwner,
  id: string,
  value: string
): Promise<SecretRow> => ({
  destinationId: null,
  connectionId: null,
  [owner]: id,
  id: crypto.randomUUID(),
  encryptedSecret: await keyring.encrypt(id, value),
  createdAt: new Date(),
  expiresAt: null
})

/** Refuses one more than there can be. With `keepPreviousHours: 0` all the others end, so there's always room. */
export async function checkSecretCount(
  db: DatabaseAdapter,
  owner: SecretOwner,
  id: string,
  keepPreviousHours: number = usuallyKeptHours
): Promise<void> {
  if (keepPreviousHours > 0 && (await readSecrets(db, owner, [id])).length >= mostSecrets) {
    throw new WebhooksError(
      "LIMIT_EXCEEDED",
      `There can be ${mostSecrets} secrets at a time. Remove an earlier one first.`
    )
  }
}

/** Saves a new secret, and has each earlier one of the same owner count for some hours more at most. */
export function toReplaceWrites(
  owner: SecretOwner,
  row: SecretRow,
  keepPreviousHours: number = usuallyKeptHours
): WriteOperation[] {
  const isTheirs = is(owner, row[owner])
  const until = after(row.createdAt, keepPreviousHours * hourMs)
  return [
    {
      type: "updateMany",
      model: secretModel,
      where: [isTheirs, isEmptyOrAfter("expiresAt", until)],
      update: { expiresAt: until }
    },
    // What has run out is of no use to anyone but a thief.
    { type: "deleteMany", model: secretModel, where: [isTheirs, isUntil("expiresAt", row.createdAt)] },
    { type: "create", model: secretModel, data: row }
  ]
}

/** One secret that counts, and whether it's the newest. */
export async function requireSecret(
  db: DatabaseAdapter,
  owner: SecretOwner,
  id: string,
  secretId: string
): Promise<{ secret: SecretRow; isNewest: boolean }> {
  const secrets = await readSecrets(db, owner, [id])
  const secret = secrets.find((row) => row.id === secretId)
  if (!secret) {
    throw notFound("secret")
  }
  return { secret, isNewest: secret === secrets[0] }
}

export const toSecretRemoval = ({ id }: SecretRow): WriteOperation => ({
  type: "deleteMany",
  model: secretModel,
  where: [is("id", id)]
})
