import { secretModel, type SecretRow } from "./schema.js"
import type { Run } from "./turn.js"
import { is } from "./where.js"

const storedPerRun = 500

/**
 * Stores secrets that an earlier `encryptionKey` encrypted again with the first one, a part in each run, so the app can
 * take the earlier key out after a while.
 */
export async function storeSecretsAgain({ config: { keyring }, tools: { db }, canStart }: Run): Promise<void> {
  const prefixes = await keyring.earlierPrefixes()
  if (prefixes.length === 0) {
    return
  }
  const rows = await db.findMany<SecretRow>({
    model: secretModel,
    matchAny: prefixes.map((value) => [{ field: "encryptedSecret", operator: "starts_with", value }]),
    limit: storedPerRun
  })
  for (const { id, destinationId, connectionId, encryptedSecret } of rows) {
    const owner = destinationId ?? connectionId!
    if (!canStart()) {
      return
    }
    // One that's damaged stays as it is, and doesn't stop the others.
    const secret = await keyring.decrypt(owner, encryptedSecret).catch(() => null)
    if (secret !== null) {
      await db.updateMany({
        model: secretModel,
        where: [is("id", id), is("encryptedSecret", encryptedSecret)],
        update: { encryptedSecret: await keyring.encrypt(owner, secret) }
      })
    }
  }
}
