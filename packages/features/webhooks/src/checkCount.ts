import type { DatabaseAdapter, Where } from "better-apps"
import type { Config } from "./config.js"
import { WebhooksError } from "./errors.js"
import { is } from "./where.js"

/** Refuses one more than an organization can have. Two that are added at the same moment can both get through. */
export async function checkCount(
  db: DatabaseAdapter,
  { maxPerOrg }: Config,
  { model, where, name }: { model: string; where: readonly Where[]; name: string }
): Promise<void> {
  if ((await db.count({ model, where: [...where, is("removedAt", null)] })) >= maxPerOrg) {
    throw new WebhooksError(
      "LIMIT_EXCEEDED",
      `An organization can have up to ${maxPerOrg} webhook ${name}${maxPerOrg === 1 ? "" : "s"}. Remove one to add another.`
    )
  }
}
