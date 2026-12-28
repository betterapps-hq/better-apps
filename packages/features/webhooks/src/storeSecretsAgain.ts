import type { Row } from "better-apps"
import type { Run } from "./run.js"
import { destinationModel, secretModel, type DestinationRow, type SecretRow } from "./schema.js"
import { is } from "./where.js"

const storedPerRun = 500

/** Stores what one column of a table keeps encrypted again with the first key, where an earlier one stored it. */
async function storeAgain<Stored extends Row & { id: string }>(
  { config: { keyring }, tools: { db }, canStart }: Run,
  prefixes: readonly string[],
  { model, field, ownerOf }: { model: string; field: keyof Stored & string; ownerOf: (row: Stored) => string }
): Promise<void> {
  const rows = await db.findMany<Stored>({
    model,
    matchAny: prefixes.map((value) => [{ field, operator: "starts_with", value }]),
    limit: storedPerRun
  })
  for (const row of rows) {
    if (!canStart()) {
      return
    }
    const stored = row[field] as string
    // One that's damaged stays as it is, and doesn't stop the others.
    const secret = await keyring.decrypt(ownerOf(row), stored).catch(() => null)
    if (secret !== null) {
      await db.updateMany({
        model,
        where: [is("id", row.id), is(field, stored)],
        update: { [field]: await keyring.encrypt(ownerOf(row), secret) }
      })
    }
  }
}

/**
 * Stores secrets and tokens that an earlier `encryptionKey` encrypted again with the first one, a part in each run, so
 * the app can take the earlier key out after a while.
 */
export async function storeSecretsAgain(run: Run): Promise<void> {
  const prefixes = await run.config.keyring.earlierPrefixes()
  if (prefixes.length === 0) {
    return
  }
  await storeAgain<SecretRow>(run, prefixes, {
    model: secretModel,
    field: "encryptedSecret",
    ownerOf: ({ destinationId, connectionId }) => destinationId ?? connectionId!
  })
  await storeAgain<DestinationRow>(run, prefixes, {
    model: destinationModel,
    field: "encryptedCredentials",
    ownerOf: ({ id }) => id
  })
}
