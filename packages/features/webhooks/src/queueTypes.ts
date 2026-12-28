// The kinds of queue that a destination can be, with what an organization needs to know to let the app in.
import { readOrg } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { WebhooksError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import type { QueueAdapter, WebhookQueueType } from "./queueAdapter.js"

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
