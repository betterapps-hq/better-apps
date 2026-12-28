// What came in from a connected system, each with what was sent and what the app made of it.
import type { ReceivedEventStatus } from "@better-apps/webhooks"
import type { ShownReceivedEvent } from "@better-apps/webhooks/client"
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
import { ChevronDownIcon, RefreshCwIcon } from "lucide-react"
import { useState } from "react"
import type { App } from "./app-types"
import { formatTime } from "./format"
import { useReceivedEvent, useReceivedEvents } from "./webhook-hooks"
import { done, LoadError, Loading, WorkButton } from "./webhook-parts"

/** What each status is called, and the color that goes with it. */
const statuses: Record<ReceivedEventStatus, { label: string; tone: string }> = {
  pending: { label: "Waiting", tone: "pending" },
  failed: { label: "Not recorded", tone: "failed" },
  handled: { label: "Recorded", tone: "delivered" }
}

export function WebhookReceived({ connectionId }: { connectionId: string }) {
  const { receivedEvents, state, error, refresh, hasMore, loadMore } = useReceivedEvents({ connectionId })
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Payments</h2>
        </CardTitle>
        <CardDescription>We keep what came in for 30 days.</CardDescription>
      </CardHeader>
      <CardContent className="stack">
        {state === "loading" && <Loading what="payments" />}
        {state === "error" && receivedEvents.length === 0 && <LoadError error={error} onRetry={() => void refresh()} />}
        {state === "ready" && receivedEvents.length === 0 && <p className="muted">Nothing came in yet.</p>}
        {receivedEvents.length > 0 && (
          <ul className="deliveries">
            {receivedEvents.map((payment) => (
              <li key={payment.id}>
                <ReceivedItem payment={payment} />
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

/** One payment. Opening it loads what was sent. */
function ReceivedItem({ payment }: { payment: ShownReceivedEvent<App> }) {
  const [isOpen, setIsOpen] = useState(false)
  const { status, error, nextAttemptTime, createdAt } = payment
  const { label, tone } = statuses[status]
  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="delivery-head">
        <span className="delivery-what">A payment</span>
        <span className={`status delivery-${tone}`}>{label}</span>
        <span className="muted delivery-when">{formatTime(new Date(createdAt))}</span>
        <ChevronDownIcon aria-hidden="true" />
      </CollapsibleTrigger>
      {error && (
        <p className="muted delivery-next">
          {error} {status === "pending" && nextAttemptTime && `Next try ${formatTime(new Date(nextAttemptTime))}.`}
        </p>
      )}
      <CollapsibleContent>
        <ReceivedDetails receivedEventId={payment.id} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function ReceivedDetails({ receivedEventId }: { receivedEventId: string }) {
  const { receivedEvent, state, error, refresh, handleAgain, isPending, writeError } = useReceivedEvent(receivedEventId)
  if (state === "loading") {
    return <Loading what="this payment" />
  }
  if (!receivedEvent) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }
  const body = JSON.stringify(receivedEvent.payload, null, 2)

  async function tryAgain() {
    const tried = await handleAgain()
    if (tried?.status === "handled") {
      done("Payment recorded")
    }
  }

  return (
    <div className="stack delivery-details">
      <CodeBlock size="sm">
        <CodeBlockHeader>
          <CodeBlockTitle>What Stripe sent</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={body} aria-label="Copy what Stripe sent" />
          </CodeBlockActions>
        </CodeBlockHeader>
        <CodeBlockContent tabIndex={0}>{body}</CodeBlockContent>
      </CodeBlock>
      {receivedEvent.status !== "handled" && (
        <div>
          <WorkButton isBusy={isPending()} busy="Trying" icon={<RefreshCwIcon />} onClick={() => void tryAgain()}>
            Try again
          </WorkButton>
        </div>
      )}
      {writeError && <p role="alert">{writeError.message}</p>}
    </div>
  )
}
