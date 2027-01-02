// The kinds of queue that a destination can be, with what an organization needs to know to let the app in.
import { readOrg } from "./access"
import type { Config } from "./config"
import type { Context } from "./context"
import { WebhooksError } from "./errors"
import type { Parsed } from "./inputs"
import type { QueueAdapter, WebhookQueueType } from "./queueAdapter"

const toQueueType = (adapter: QueueAdapter, orgId: string | null): WebhookQueueType => ({
  ...adapter.getSetup?.({ orgId }),
  type: adapter.type
})

export async function listQueueTypes(
  config: Config,
  context: Context,
  input: Parsed<"listQueueTypes">
): Promise<{ queueTypes: WebhookQueueType[] }> {
  const orgId = await readOrg(config, context, input?.orgId)
  return { queueTypes: [...config.queues.values()].map((adapter) => toQueueType(adapter, orgId)) }
}

export async function getQueueType(
  config: Config,
  context: Context,
  { type, orgId }: Parsed<"queueType">
): Promise<{ queueType: WebhookQueueType }> {
  const owner = await readOrg(config, context, orgId)
  const adapter = config.queues.get(type)
  if (!adapter) {
    throw new WebhooksError("NOT_FOUND", "This app doesn't offer this kind of queue.")
  }
  return { queueType: toQueueType(adapter, owner) }
}
