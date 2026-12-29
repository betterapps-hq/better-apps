// The page that changes a webhook's name, where its events go and which ones it gets.
import type { DestinationChanges } from "@better-apps/webhooks/react"
import { buttonVariants } from "@buildkitgg/shadcn"
import { Link, useNavigate } from "@tanstack/react-router"
import type { App } from "./app-types"
import { WebhookForm, type WebhookInput } from "./webhook-form"
import { useWebhookDestination, useWebhookQueueTypes } from "./webhook-hooks"
import { done, focusHeading, LoadError, Loading, NoWebhook, webhookHeadingId } from "./webhook-parts"

interface EditWebhookProps {
  webhookId: string
  /** Whether someone came because its queue stopped letting us in. */
  isForAccess: boolean
}

/** The page's content for a signed-in person. */
export function EditWebhook({ webhookId, isForAccess }: EditWebhookProps) {
  const { destination, state, error, refresh, update, writeError } = useWebhookDestination(webhookId)
  const queues = useWebhookQueueTypes()
  const navigate = useNavigate()
  if (state === "loading") {
    return <Loading what="this webhook" />
  }
  if (!destination) {
    return <NoWebhook error={error} onRetry={() => void refresh()} />
  }
  if (queues.state === "loading") {
    return <Loading what="this webhook" />
  }
  if (queues.state === "error" && queues.queueTypes.length === 0) {
    return <LoadError error={queues.error} onRetry={() => void queues.refresh()} />
  }
  const now = destination.queue

  async function save({ name, queue, ...input }: WebhookInput) {
    // Without a token, a queue at Cloudflare that's still the same keeps the one it has.
    const isSame =
      queue?.type === "cloudflareQueues" &&
      now?.type === "cloudflareQueues" &&
      queue.apiToken === "" &&
      queue.accountId === now.accountId &&
      queue.queueId === now.queueId
    const changes: DestinationChanges<App> = {
      ...input,
      description: name || null,
      ...(queue && !isSame && { queue })
    }
    if (await update(changes)) {
      await navigate({ to: "/settings/webhooks/$destinationId", params: { destinationId: webhookId } })
      focusHeading(webhookHeadingId)
      done("Changes saved")
    }
  }

  return (
    <WebhookForm
      webhook={destination}
      queueTypes={queues.queueTypes}
      save={save}
      error={writeError}
      isForAccess={isForAccess}
      submit="Save changes"
      busy="Saving changes"
      cancel={
        <Link
          to="/settings/webhooks/$destinationId"
          params={{ destinationId: webhookId }}
          className={buttonVariants({ variant: "ghost" })}
        >
          Cancel
        </Link>
      }
    />
  )
}
