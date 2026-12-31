// An organization's webhooks: what each is for, how it's doing, and the systems that send some themselves.
import type { ShownDestination } from "@better-apps/webhooks/client"
import {
  Button,
  buttonVariants,
  Card,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { PlusIcon, WebhookIcon } from "lucide-react"
import type { App } from "./app-types"
import { formatMoment } from "./format"
import { nameCompanies } from "./queue-services"
import { WebhookConnections } from "./webhook-connections"
import { describeEvent } from "./webhook-events"
import { useWebhookDeliveries, useWebhookDestinations, useWebhookQueueTypes } from "./webhook-hooks"
import { Ago, LoadError, Loading, OnlyOwners, WebhookPlace, webhooksHeadingId, WebhookStatus } from "./webhook-parts"

type Webhook = ShownDestination<App>

/** The page for a signed-in person: the webhooks there are, and the button that adds one. */
export function WebhookSettings() {
  const { destinations, canManage } = useWebhookDestinations()
  return (
    <>
      <div className="page-head">
        <div>
          {/* Focus lands here after a removal, since the removed webhook's page is gone. */}
          <h1 id={webhooksHeadingId} tabIndex={-1}>
            Webhooks
          </h1>
          <p>Tell your own systems what happens to your invoices, as it happens.</p>
        </div>
        {canManage && destinations.length > 0 && <AddWebhookLink />}
      </div>
      <Webhooks />
    </>
  )
}

const AddWebhookLink = () => (
  <Link to="/settings/webhooks/new" className={buttonVariants({ className: "wide-on-phones" })}>
    <PlusIcon />
    Add webhook
  </Link>
)

function Webhooks() {
  const { destinations, canManage, state, error, refresh, hasMore, loadMore } = useWebhookDestinations()
  if (state === "loading") {
    return <Loading what="webhooks" />
  }
  if (canManage === false) {
    return <OnlyOwners />
  }
  if (state === "error" && destinations.length === 0) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }
  return (
    <div className="webhook-sections">
      {destinations.length === 0 ? (
        <NoWebhooks />
      ) : (
        <Card className="webhook-list">
          <div className="webhook-columns" aria-hidden="true">
            <span>Name</span>
            <span>Events</span>
            <span>Last delivery</span>
            <span>Status</span>
          </div>
          <ul aria-labelledby={webhooksHeadingId}>
            {destinations.map((webhook) => (
              <WebhookRow key={webhook.id} webhook={webhook} />
            ))}
          </ul>
        </Card>
      )}
      {hasMore && (
        <div>
          <Button variant="outline" onClick={() => void loadMore()}>
            Show more
          </Button>
        </div>
      )}
      <WebhookConnections />
    </div>
  )
}

function NoWebhooks() {
  const { queueTypes } = useWebhookQueueTypes()
  const orQueue = queueTypes.length > 0 ? `, or a queue at ${nameCompanies(queueTypes)}` : ""
  return (
    <Card>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <WebhookIcon />
          </EmptyMedia>
          <EmptyTitle>
            <h2>No webhooks yet</h2>
          </EmptyTitle>
          <EmptyDescription>
            Add a system that should know about your invoices. A web address is all you need{orQueue}.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <AddWebhookLink />
        </EmptyContent>
      </Empty>
    </Card>
  )
}

/** The events a webhook gets, in a few words. */
function describeEvents({ events }: Webhook): string {
  const [first] = events
  if (!first || events.includes("*")) {
    return "All events"
  }
  return events.length === 1 ? describeEvent(first) : `${events.length} events`
}

/** One webhook, which opens from anywhere on its row. */
function WebhookRow({ webhook }: { webhook: Webhook }) {
  return (
    <li className="webhook-row">
      <Link to="/settings/webhooks/$destinationId" params={{ destinationId: webhook.id }}>
        {webhook.description || <WebhookPlace webhook={webhook} />}
      </Link>
      {webhook.description && <WebhookPlace webhook={webhook} />}
      <span className="webhook-wants">
        <span className="visually-hidden">Events: </span>
        {describeEvents(webhook)}
      </span>
      <span className="webhook-last">
        <span className="webhook-label">Last delivery: </span>
        <LastDelivery webhook={webhook} />
        <Missing webhook={webhook} />
      </span>
      <WebhookStatus webhook={webhook} />
    </li>
  )
}

/** How many events its system still misses, when there are any. */
function Missing({ webhook: { pendingCount, failedCount } }: { webhook: Webhook }) {
  const missing = [
    ...(pendingCount > 0 ? [`${pendingCount} waiting`] : []),
    ...(failedCount > 0 ? [`${failedCount} failed`] : [])
  ]
  return missing.length > 0 && <span className="webhook-missing">{missing.join(", ")}</span>
}

/** When the newest event that arrived happened, as in the webhook's own list, or since when nothing arrives. */
function LastDelivery({ webhook }: { webhook: Webhook }) {
  const { failingSince } = webhook
  const { deliveries, state } = useWebhookDeliveries(
    failingSince ? null : { destinationId: webhook.id, status: ["delivered"], limit: 1 }
  )
  if (failingSince) {
    return <span className="ago">none since {formatMoment(new Date(failingSince))}</span>
  }
  const [last] = deliveries
  if (last) {
    return <Ago time={last.event.timestamp} />
  }
  return state === "ready" ? <span className="ago">none yet</span> : null
}
