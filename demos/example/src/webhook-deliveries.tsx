// What was sent to a webhook and what still waits, each with its body and every try.
import type { DeliveryStatus } from "@better-apps/webhooks"
import type { ShownDelivery } from "@better-apps/webhooks/client"
import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  CodeBlockContent,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronDownIcon, CopyIcon, SendIcon } from "lucide-react"
import { useState } from "react"
import type { App } from "./app-types"
import { copy } from "./copy"
import { formatMoment, formatTime } from "./format"
import { describeEvent } from "./webhook-events"
import { useWebhookDeliveries, useWebhookDelivery } from "./webhook-hooks"
import { Ago, describeAttempt, LoadError, Loading, WorkButton } from "./webhook-parts"

/** Which deliveries show: one status, or all of them. */
export type DeliveryFilter = DeliveryStatus | undefined

const statusLabels: Record<DeliveryStatus, string> = { pending: "Waiting", failed: "Failed", delivered: "Delivered" }

const filters: { status: DeliveryFilter; label: string; empty: string }[] = [
  { status: undefined, label: "All", empty: "Nothing sent yet" },
  { status: "pending", label: statusLabels.pending, empty: "Nothing is waiting" },
  { status: "failed", label: statusLabels.failed, empty: "Nothing failed" },
  { status: "delivered", label: statusLabels.delivered, empty: "Nothing delivered yet" }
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
    <Card className="webhook-log">
      <CardHeader className="border-b">
        <CardTitle>
          <h2>Deliveries</h2>
        </CardTitle>
        <CardDescription>We keep them for 30 days.</CardDescription>
        <CardAction>
          <nav className="segments" aria-label="Deliveries">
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
        </CardAction>
      </CardHeader>
      {state === "loading" && (
        <CardContent>
          <Loading what="deliveries" />
        </CardContent>
      )}
      {state === "error" && deliveries.length === 0 && (
        <CardContent>
          <LoadError error={error} onRetry={() => void refresh()} />
        </CardContent>
      )}
      {state === "ready" && deliveries.length === 0 && <NoDeliveries filter={filter} />}
      {deliveries.length > 0 && (
        <ul>
          {deliveries.map((delivery) => (
            <li key={delivery.id}>
              <DeliveryItem delivery={delivery} />
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <CardContent>
          <Button variant="outline" onClick={() => void loadMore()}>
            Show more
          </Button>
        </CardContent>
      )}
    </Card>
  )
}

function NoDeliveries({ filter }: { filter: DeliveryFilter }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          <h3>{filters.find(({ status }) => status === filter)?.empty}</h3>
        </EmptyTitle>
        {!filter && <EmptyDescription>Send a test to see if your system gets it.</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  )
}

/** How far a delivery is: how its last try went, and when the next one is. */
function describeProgress({ status, lastAttempt, nextAttemptTime }: ShownDelivery<App>): string {
  if (!lastAttempt) {
    return "Not tried yet"
  }
  if (lastAttempt.status === "delivered") {
    return `Accepted in ${lastAttempt.durationMs} ms`
  }
  const tried = describeAttempt(lastAttempt)
  if (status === "delivered") {
    return `Sent again. ${tried}`
  }
  return nextAttemptTime ? `${tried}. Next try: ${formatMoment(new Date(nextAttemptTime))}` : tried
}

/** One delivery. Opening it loads what was sent, and every try. */
function DeliveryItem({ delivery }: { delivery: ShownDelivery<App> }) {
  const [isOpen, setIsOpen] = useState(false)
  const { event, status } = delivery
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="webhook-delivery">
        <span className={`status delivery-${status}`}>{statusLabels[status]}</span>
        <span className="delivery-what">{describeEvent(event.type)}</span>
        <span className="delivery-progress">{describeProgress(delivery)}</span>
        <Ago time={event.timestamp} />
        <ChevronDownIcon aria-hidden="true" />
      </CollapsibleTrigger>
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
    <div className="stack webhook-sent">
      <CodeBlock size="sm">
        <CodeBlockContent tabIndex={0} aria-label="What we sent">
          {body}
        </CodeBlockContent>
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
        <Button variant="ghost" onClick={() => void copy(body, "Event")}>
          <CopyIcon />
          Copy
        </Button>
        {hasMore && (
          <Button variant="ghost" onClick={() => void loadMore()}>
            Show earlier tries
          </Button>
        )}
      </div>
      {writeError && <p role="alert">{writeError.message}</p>}
    </div>
  )
}
