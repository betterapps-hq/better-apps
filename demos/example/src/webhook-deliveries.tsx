// What was sent to a webhook and what still waits, each with its body and every try.
import type { DeliveryStatus } from "@better-apps/webhooks"
import type { ShownDelivery } from "@better-apps/webhooks/client"
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronDownIcon, SendIcon } from "lucide-react"
import { useState } from "react"
import type { App } from "./app-types"
import { formatTime } from "./format"
import { describeEvent } from "./webhook-events"
import { useWebhookDeliveries, useWebhookDelivery } from "./webhook-hooks"
import { describeAttempt, LoadError, Loading, WorkButton } from "./webhook-parts"

/** Which deliveries show: one status, or all of them. */
export type DeliveryFilter = DeliveryStatus | undefined

const statusLabels: Record<DeliveryStatus, string> = { pending: "Waiting", failed: "Failed", delivered: "Delivered" }

const filters: { status: DeliveryFilter; label: string; empty: string }[] = [
  { status: undefined, label: "All", empty: "Nothing sent yet. Send a test, or change an invoice." },
  { status: "pending", label: statusLabels.pending, empty: "Nothing is waiting." },
  { status: "failed", label: statusLabels.failed, empty: "Nothing failed." },
  { status: "delivered", label: statusLabels.delivered, empty: "Nothing delivered yet." }
]

export const isDeliveryStatus = (status: unknown): status is DeliveryStatus =>
  typeof status === "string" && Object.hasOwn(statusLabels, status)

interface WebhookDeliveriesProps {
  webhookId: string
  filter: DeliveryFilter
}

export function WebhookDeliveries({ webhookId, filter }: WebhookDeliveriesProps) {
  const { deliveries, state, error, refresh, hasMore, loadMore } = useWebhookDeliveries({
    destinationId: webhookId,
    ...(filter ? { status: [filter] } : {})
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Deliveries</h2>
        </CardTitle>
        <CardDescription>We keep them for 30 days.</CardDescription>
      </CardHeader>
      <CardContent className="stack">
        <nav className="list-views" aria-label="Deliveries">
          {filters.map(({ status, label }) => (
            <Link
              key={label}
              to="/settings/webhooks/$destinationId"
              params={{ destinationId: webhookId }}
              search={{ status }}
              replace
              resetScroll={false}
              activeOptions={{ exact: true }}
              aria-current={status === filter ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        {state === "loading" && <Loading what="deliveries" />}
        {state === "error" && deliveries.length === 0 && <LoadError error={error} onRetry={() => void refresh()} />}
        {state === "ready" && deliveries.length === 0 && (
          <p className="muted">{filters.find(({ status }) => status === filter)?.empty}</p>
        )}
        {deliveries.length > 0 && (
          <ul className="deliveries">
            {deliveries.map((delivery) => (
              <li key={delivery.id}>
                <DeliveryItem delivery={delivery} />
              </li>
            ))}
          </ul>
        )}
        {hasMore && (
          <div>
            <Button variant="outline" onClick={() => void loadMore()}>
              Show more
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** One delivery. Opening it loads what was sent, and every try. */
function DeliveryItem({ delivery }: { delivery: ShownDelivery<App> }) {
  const [isOpen, setIsOpen] = useState(false)
  const { event, status, lastAttempt, nextAttemptTime } = delivery
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="delivery-head">
        <span className="delivery-what">{describeEvent(event.type)}</span>
        <span className={`status delivery-${status}`}>{statusLabels[status]}</span>
        <span className="muted delivery-when">{formatTime(new Date(event.timestamp))}</span>
        <ChevronDownIcon aria-hidden="true" />
      </CollapsibleTrigger>
      {status === "pending" && (lastAttempt ?? nextAttemptTime) && (
        <p className="muted delivery-next">
          {lastAttempt && `${describeAttempt(lastAttempt)}. `}
          {nextAttemptTime && `Next try ${formatTime(new Date(nextAttemptTime))}.`}
        </p>
      )}
      <CollapsibleContent>
        <DeliveryDetails deliveryId={delivery.id} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function DeliveryDetails({ deliveryId }: { deliveryId: string }) {
  const { delivery, attempts, state, error, refresh, hasMore, loadMore, resend, isPending, writeError } =
    useWebhookDelivery(deliveryId)
  if (state === "loading") {
    return <Loading what="this delivery" />
  }
  if (!delivery) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }
  const body = JSON.stringify(delivery.payload, null, 2)
  return (
    <div className="stack delivery-details">
      <CodeBlock size="sm">
        <CodeBlockHeader>
          <CodeBlockTitle>What we sent</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={body} aria-label="Copy what we sent" />
          </CodeBlockActions>
        </CodeBlockHeader>
        <CodeBlockContent tabIndex={0}>{body}</CodeBlockContent>
      </CodeBlock>
      {attempts.length > 0 && (
        <ul className="delivery-attempts" aria-label="Tries, the latest first">
          {attempts.map((attempt) => (
            <li key={attempt.id}>
              <span className={`status delivery-${attempt.status}`}>{describeAttempt(attempt)}</span>
              <span className="muted">{formatTime(new Date(attempt.startTime))}</span>
              {attempt.responseBody && <code>{attempt.responseBody}</code>}
            </li>
          ))}
        </ul>
      )}
      <div className="domain-actions">
        <WorkButton isBusy={isPending()} busy="Sending" icon={<SendIcon />} onClick={() => void resend()}>
          Send again
        </WorkButton>
        {hasMore && (
          <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
            Show earlier tries
          </Button>
        )}
      </div>
      {writeError && <p role="alert">{writeError.message}</p>}
    </div>
  )
}
