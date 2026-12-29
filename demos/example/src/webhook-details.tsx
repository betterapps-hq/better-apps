// One webhook: how it's doing, what was sent, a test, its details and its secrets.
import type { ShownDestination } from "@better-apps/webhooks/client"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn
} from "@buildkitgg/shadcn"
import { ControlledSelect, FormField } from "@buildkitgg/shadcn-form-controls"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  CirclePauseIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  RefreshCwIcon,
  SendIcon,
  Trash2Icon,
  TriangleAlertIcon
} from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import type { App } from "./app-types"
import { dayOf, formatDate, formatMoment, plural } from "./format"
import { describeQueue, queueServices } from "./queue-services"
import { modals } from "./ui"
import { WebhookDeliveries, type DeliveryFilter } from "./webhook-deliveries"
import { describeEvent } from "./webhook-events"
import { useLiveWebhooks, useWebhookDeliveries, useWebhookDestination, useWebhookEventTypes } from "./webhook-hooks"
import {
  describeAttempt,
  done,
  focusHeading,
  Loading,
  nameOf,
  NoWebhook,
  SecretList,
  showSecret,
  webhookHeadingId,
  WebhookPlace,
  webhooksHeadingId,
  WebhookStatus,
  WorkButton
} from "./webhook-parts"

type Webhook = ShownDestination<App>

interface WebhookDetailsProps {
  webhookId: string
  filter: DeliveryFilter
  /** What each invoice is called, by its id. */
  invoiceNumbers: Record<string, string>
}

/** The page for a signed-in person. */
export function WebhookDetails({ webhookId, filter, invoiceNumbers }: WebhookDetailsProps) {
  useLiveWebhooks()
  const { destination, state, error, refresh } = useWebhookDestination(webhookId)
  const [isRemoved, setIsRemoved] = useState(false)
  const navigate = useNavigate()

  async function leave() {
    setIsRemoved(true)
    done("Webhook removed")
    await navigate({ to: "/settings/webhooks" })
    focusHeading(webhooksHeadingId)
  }

  // Whoever removed it doesn't need to hear that it isn't there anymore.
  if (isRemoved) {
    return null
  }
  return (
    <>
      <div className="page-head">
        <div className="webhook-title">
          <div>
            {/* Focus lands here once a new webhook is there. */}
            <h1 id={webhookHeadingId} tabIndex={-1}>
              {destination ? nameOf(destination) : "Webhook"}
            </h1>
            {destination && <WebhookStatus webhook={destination} />}
          </div>
          {destination?.description && <WebhookPlace webhook={destination} />}
        </div>
        {destination && <Actions webhook={destination} onRemoved={() => void leave()} />}
      </div>
      {state === "loading" && <Loading what="this webhook" />}
      {state !== "loading" && !destination && <NoWebhook error={error} onRetry={() => void refresh()} />}
      {destination && (
        <div className="webhook-sections">
          <Notice webhook={destination} />
          <div className="webhook-page">
            <WebhookDeliveries webhook={destination} filter={filter} invoiceNumbers={invoiceNumbers} />
            <div className="webhook-side">
              <SendTest webhookId={webhookId} />
              <Details webhook={destination} />
              {!destination.queue && <Secrets webhookId={webhookId} />}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

interface ActionsProps {
  webhook: Webhook
  onRemoved(): void
}

function Actions({ webhook, onRemoved }: ActionsProps) {
  const { update, remove, isPending, writeError } = useWebhookDestination(webhook.id)
  const isOn = webhook.status === "enabled"

  async function turn() {
    if (await update({ status: isOn ? "paused" : "enabled" })) {
      done(isOn ? "Webhook paused" : "Webhook turned on")
    }
  }

  async function removeWebhook() {
    const { url, queue } = webhook
    const place = queue ? "this queue" : url
    const secret = queue && queueServices[queue.type].secret
    const what = secret
      ? `stop sending events to ${place}, forget its ${secret}, and delete its deliveries`
      : `stop sending events to ${place} and delete its deliveries`
    const isSure = await modals.confirm({
      title: "Remove this webhook?",
      description: `We’ll ${what}. You can’t undo this.`,
      confirmLabel: "Remove webhook"
    })
    if (isSure && (await remove())) {
      onRemoved()
    }
  }

  return (
    <>
      <div className="webhook-actions">
        <Link
          to="/settings/webhooks/$destinationId/edit"
          params={{ destinationId: webhook.id }}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          <PencilIcon />
          Edit
        </Link>
        <WorkButton
          isBusy={isPending()}
          busy="Working"
          icon={isOn ? <PauseIcon /> : <PlayIcon />}
          onClick={() => void turn()}
        >
          {isOn ? "Pause" : "Turn on"}
        </WorkButton>
        <WorkButton
          variant="ghost"
          isBusy={isPending()}
          busy="Working"
          icon={<Trash2Icon />}
          onClick={() => void removeWebhook()}
        >
          Remove
        </WorkButton>
      </div>
      {writeError && (
        <p role="alert" className="webhook-problem">
          {writeError.message}
        </p>
      )}
    </>
  )
}

/** Whether a queue's service didn't let us in when events stopped arriving, as when someone deleted the token there. */
function useIsLockedOut({ id, queue, failingSince }: Webhook): boolean {
  // What was tried back then is still waiting. The oldest go out first, so it's among the first of these, however many
  // wait behind it without a try.
  const { deliveries } = useWebhookDeliveries(
    queue && failingSince ? { destinationId: id, status: ["pending"], to: failingSince, direction: "asc" } : null
  )
  const statusCode = deliveries.findLast(({ lastAttempt }) => lastAttempt)?.lastAttempt?.statusCode
  return !!queue && !!statusCode && queueServices[queue.type].refusal.statusCodes.includes(statusCode)
}

/** What someone should know about a webhook that isn't simply on. */
function Notice({ webhook }: { webhook: Webhook }) {
  const { queue, status, statusReason, failingSince, pendingCount, nextAttemptTime } = webhook
  const isLockedOut = useIsLockedOut(webhook)
  const service = queue && queueServices[queue.type]
  const receiver = queue ? "queue" : "system"
  const waiting = plural(pendingCount, "event is", "events are")
  const waits =
    pendingCount > 0
      ? `${waiting} waiting, and new ones wait too. They go out when you turn it on.`
      : "New events wait until you turn it on."
  const nextTry = nextAttemptTime ? `Next try: ${formatMoment(new Date(nextAttemptTime))}. ` : ""
  const refusal = isLockedOut ? service?.refusal : undefined
  if (status === "enabled" && !failingSince) {
    return null
  }
  if (status === "paused" && !statusReason) {
    return (
      <Alert className="webhook-notice">
        <CirclePauseIcon />
        <AlertTitle>This webhook is paused</AlertTitle>
        <AlertDescription>{waits}</AlertDescription>
      </Alert>
    )
  }
  if (status === "disabled") {
    return (
      <Problem title="This webhook is off">
        {statusReason === "gone"
          ? `We turned it off because ${service ? `${service.company} says this queue` : "your system says this address"} is gone. `
          : ""}
        Events aren’t kept while it’s off.
      </Problem>
    )
  }
  return (
    <Problem
      title={refusal?.title ?? `Your ${receiver} isn’t accepting events`}
      action={
        refusal && (
          <Link
            to="/settings/webhooks/$destinationId/edit"
            params={{ destinationId: webhook.id }}
            search={{ field: "access" }}
            className={buttonVariants()}
          >
            {refusal.action}
          </Link>
        )
      }
    >
      {status === "paused"
        ? `We paused this webhook because nothing arrived for 3 days. ${waits}`
        : `Nothing has arrived since ${formatMoment(new Date(failingSince ?? 0))}${pendingCount > 0 ? `, and ${waiting} waiting` : ""}. ${nextTry}We’ll pause this webhook if nothing arrives for 3 days.`}
    </Problem>
  )
}

interface ProblemProps {
  title: string
  /** What fixes it, when that's one thing. */
  action?: ReactNode
  children: ReactNode
}

const Problem = ({ title, action, children }: ProblemProps) => (
  <Alert className="webhook-notice webhook-notice-problem">
    <TriangleAlertIcon />
    <AlertTitle>{title}</AlertTitle>
    <AlertDescription>{children}</AlertDescription>
    {action && <AlertAction>{action}</AlertAction>}
  </Alert>
)

/** Where a webhook's events go exactly, which ones, and since when. */
function Details({ webhook: { url, queue, events, createdAt } }: { webhook: Webhook }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Details</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="webhook-facts">
          {queue ? (
            describeQueue(queue).facts.map(({ label, value }) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))
          ) : (
            <Fact label="Address">{url}</Fact>
          )}
          <Fact label="Events">
            {events.includes("*") ? (
              "All events, including ones we add later"
            ) : (
              <ul>
                {events.map((type) => (
                  <li key={type}>{describeEvent(type)}</li>
                ))}
              </ul>
            )}
          </Fact>
          <Fact label="Added">{formatDate(dayOf(new Date(createdAt)))}</Fact>
        </dl>
      </CardContent>
    </Card>
  )
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

const plainTest = "webhook.test"

function SendTest({ webhookId }: { webhookId: string }) {
  const { sendTest, isPending, writeError } = useWebhookDestination(webhookId)
  const { eventTypes } = useWebhookEventTypes()
  const [type, setType] = useState<string | null>(plainTest)
  const [result, setResult] = useState<string | null>(null)
  const chosen = eventTypes.find((eventType) => eventType.type === type)

  async function send() {
    setResult(null)
    const sent = await sendTest(chosen ? { type: chosen.type } : {})
    setResult(sent && describeAttempt(sent.attempt))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Send a test</h2>
        </CardTitle>
        <CardDescription>It has sample data and is marked as a test.</CardDescription>
      </CardHeader>
      <CardContent className="stack">
        <div className="webhook-test">
          <FormField label="Event">
            {(control) => (
              <ControlledSelect
                {...control}
                value={type}
                onChange={setType}
                items={[
                  { value: plainTest, label: "A test without data" },
                  ...eventTypes
                    .filter(({ hasExample }) => hasExample)
                    .map((eventType) => ({ value: eventType.type, label: describeEvent(eventType.type) }))
                ]}
              />
            )}
          </FormField>
          <WorkButton isBusy={isPending()} busy="Sending test" icon={<SendIcon />} onClick={() => void send()}>
            Send test
          </WorkButton>
        </div>
        <output className="webhook-result">{result}</output>
        {writeError && <p role="alert">{writeError.message}</p>}
      </CardContent>
    </Card>
  )
}

function Secrets({ webhookId }: { webhookId: string }) {
  const { secrets, rotateSecret, removeSecret, isPending, writeError } = useWebhookDestination(webhookId)
  const heading = useRef<HTMLHeadingElement>(null)

  async function makeNew() {
    const isSure = await modals.confirm({
      title: "Create a new secret?",
      description: "The one you have now works for 24 more hours, so you have time to put the new one in your system.",
      confirmLabel: "Create new secret"
    })
    const made = isSure && (await rotateSecret())
    if (made) {
      showSecret(made.value)
    }
  }

  async function removeEarlier(earlier: { id: string }) {
    const isSure = await modals.confirm({
      title: "Remove the earlier secret?",
      description: "Any system that still uses it will refuse our requests.",
      confirmLabel: "Remove secret"
    })
    if (isSure && (await removeSecret(earlier))) {
      done("Secret removed")
      heading.current?.focus()
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 ref={heading} tabIndex={-1}>
            Secret
          </h2>
        </CardTitle>
        <CardDescription>Your system uses it to check that a request is from us.</CardDescription>
      </CardHeader>
      <CardContent className="stack">
        <SecretList secrets={secrets} isPending={isPending} onRemove={(earlier) => void removeEarlier(earlier)} />
        {writeError && <p role="alert">{writeError.message}</p>}
        <div>
          <WorkButton isBusy={isPending()} busy="Working" icon={<RefreshCwIcon />} onClick={() => void makeNew()}>
            Create a new secret
          </WorkButton>
        </div>
      </CardContent>
    </Card>
  )
}
