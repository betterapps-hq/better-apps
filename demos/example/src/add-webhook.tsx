// The page that adds a webhook, and then opens it.
import { buttonVariants } from "@buildkitgg/shadcn"
import { Link, useNavigate } from "@tanstack/react-router"
import { WebhookForm, type WebhookInput } from "./webhook-form"
import { useWebhookDestinations, useWebhookQueueTypes } from "./webhook-hooks"
import { done, focusHeading, LoadError, Loading, OnlyOwners, showSecret, webhookHeadingId } from "./webhook-parts"

/** The page's content for a signed-in person. */
export function AddWebhook() {
  const { create, canManage, state, error, refresh, writeError } = useWebhookDestinations()
  const queues = useWebhookQueueTypes()
  const navigate = useNavigate()
  if (state === "loading" || queues.state === "loading") {
    return <Loading what="the form" />
  }
  if (canManage === false) {
    return <OnlyOwners />
  }
  if (state === "error" && canManage === null) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }
  if (queues.state === "error" && queues.queueTypes.length === 0) {
    return <LoadError error={queues.error} onRetry={() => void queues.refresh()} />
  }

  async function add({ name, ...input }: WebhookInput) {
    const made = await create({ ...input, ...(name && { description: name }) })
    if (!made) {
      return
    }
    await navigate({ to: "/settings/webhooks/$destinationId", params: { destinationId: made.destination.id } })
    focusHeading(webhookHeadingId)
    if (made.secret) {
      showSecret(made.secret.value)
    } else {
      done("Webhook added")
    }
  }

  return (
    <WebhookForm
      queueTypes={queues.queueTypes}
      save={add}
      error={writeError}
      submit="Add webhook"
      busy="Adding webhook"
      cancel={
        <Link to="/settings/webhooks" className={buttonVariants({ variant: "ghost" })}>
          Cancel
        </Link>
      }
    />
  )
}
