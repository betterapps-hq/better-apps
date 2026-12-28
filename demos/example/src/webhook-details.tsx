// One webhook: how it's doing, a test, what was sent, its address and events, and its secrets.
import { useBetterApps } from "@better-apps/react"
import { createWebhooksClient, type ShownDestination } from "@better-apps/webhooks/client"
import type { DestinationChanges } from "@better-apps/webhooks/react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, toast } from "@buildkitgg/shadcn"
import { ControlledSelect, FormField } from "@buildkitgg/shadcn-form-controls"
import { useNavigate } from "@tanstack/react-router"
import { BetterAppsClientError, type BetterAppsClient } from "better-apps/client"
import { PauseIcon, PlayIcon, RefreshCwIcon, SendIcon, Trash2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { App } from "./app-types"
import { formatTime } from "./format"
import { modals } from "./ui"
import { WebhookDeliveries, type DeliveryFilter } from "./webhook-deliveries"
import { describeEvent } from "./webhook-events"
import { WebhookForm, type WebhookInput } from "./webhook-form"
import { useWebhookDestination, useWebhookEventTypes } from "./webhook-hooks"
import {
  describeAttempt,
  LoadError,
  Loading,
  SecretDialog,
  webhooksHeadingId,
  WebhookStatus,
  WorkButton
} from "./webhook-parts"

type Webhook = ShownDestination<App>

const done = (title: string) => void toast.add({ title, timeout: 4000 })

/** Loads what's on the page again every 10 seconds while someone looks at it, so deliveries show up by themselves. */
function useLiveWebhooks() {
  const client = useBetterApps<BetterAppsClient<App>>()
  useEffect(() => {
    const webhooks = createWebhooksClient(client)
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        webhooks.refresh()
      }
    }, 10_000)
    return () => clearInterval(timer)
  }, [client])
}

interface WebhookDetailsProps {
  webhookId: string
  filter: DeliveryFilter
}

/** The page's content for a signed-in person. */
export function WebhookDetails({ webhookId, filter }: WebhookDetailsProps) {
  useLiveWebhooks()
  const { destination, state, error, refresh } = useWebhookDestination(webhookId)
  const [isRemoved, setIsRemoved] = useState(false)
  const navigate = useNavigate()

  async function leave() {
    setIsRemoved(true)
    done("Webhook removed")
    await navigate({ to: "/settings/webhooks" })
    document.getElementById(webhooksHeadingId)?.focus()
  }

  // Whoever removed it doesn't need to hear that it isn't there anymore.
  if (isRemoved) {
    return null
  }
  if (state === "loading") {
    return <Loading what="this webhook" />
  }
  if (!destination) {
    // The server doesn't say which of the two it is, so nobody learns what another organization has.
    return error instanceof BetterAppsClientError && error.code === "NOT_FOUND" ? (
      <p role="alert">We can’t find this webhook. It was removed, or only your organization’s owner can see it.</p>
    ) : (
      <LoadError error={error} onRetry={() => void refresh()} />
    )
  }
  return (
    <div className="stack">
      <Overview webhook={destination} onRemoved={() => void leave()} />
      <SendTest webhookId={webhookId} />
      <WebhookDeliveries webhookId={webhookId} filter={filter} />
      <ChangeWebhook webhook={destination} />
      <Secrets webhookId={webhookId} />
    </div>
  )
}

/** What someone should know about a webhook that isn't simply on. */
function explain({ status, statusReason, failingSince }: Webhook): string | null {
  switch (status) {
    case "enabled":
      return (
        failingSince &&
        `Your system hasn’t accepted anything since ${formatTime(new Date(failingSince))}. We’ll keep trying, and pause this webhook after 3 days.`
      )
    case "paused":
      return statusReason === "failing"
        ? "We paused it because your system didn’t accept anything for 3 days. New events wait until you turn it on."
        : "New events wait until you turn it on."
    case "disabled":
      return "We turned it off because your system says this address is gone. Events aren’t kept while it’s off."
  }
}

interface OverviewProps {
  webhook: Webhook
  onRemoved(): void
}

function Overview({ webhook, onRemoved }: OverviewProps) {
  const { update, remove, isPending, writeError } = useWebhookDestination(webhook.id)
  const isOn = webhook.status === "enabled"
  const explanation = explain(webhook)

  async function turn() {
    if (await update({ status: isOn ? "paused" : "enabled" })) {
      done(isOn ? "Webhook paused" : "Webhook turned on")
    }
  }

  async function removeWebhook() {
    const isSure = await modals.confirm({
      title: "Remove this webhook?",
      description: `We’ll stop sending events to ${webhook.url} and delete its deliveries. You can’t undo this.`,
      confirmLabel: "Remove webhook"
    })
    if (isSure && (await remove())) {
      onRemoved()
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="webhook-address">{webhook.url}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="stack">
        <div className="domain-head">
          <WebhookStatus webhook={webhook} />
          <div className="domain-actions">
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
        </div>
        {explanation && <p className="webhook-note">{explanation}</p>}
        {writeError && <p role="alert">{writeError.message}</p>}
      </CardContent>
    </Card>
  )
}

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

function ChangeWebhook({ webhook }: { webhook: Webhook }) {
  const { update, writeError } = useWebhookDestination(webhook.id)

  async function save(input: WebhookInput) {
    const isSaved = (await update(input satisfies DestinationChanges<App>)) !== null
    if (isSaved) {
      done("Changes saved")
    }
    return isSaved
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Address and events</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <WebhookForm webhook={webhook} save={save} error={writeError} submit="Save changes" busy="Saving changes" />
      </CardContent>
    </Card>
  )
}

function Secrets({ webhookId }: { webhookId: string }) {
  const { secrets, rotateSecret, removeSecret, isPending, writeError } = useWebhookDestination(webhookId)
  const [secret, setSecret] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  async function makeNew() {
    const isSure = await modals.confirm({
      title: "Create a new secret?",
      description: "The one you have now works for 24 more hours, so you have time to put the new one in your system.",
      confirmLabel: "Create new secret"
    })
    if (isSure) {
      setSecret((await rotateSecret())?.value ?? null)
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
        <ul className="webhook-secrets">
          {secrets.map(({ id, createdAt, expiresAt }) => (
            <li key={id}>
              <span>
                Created {formatTime(new Date(createdAt))}
                {expiresAt && <span className="muted">, works until {formatTime(new Date(expiresAt))}</span>}
              </span>
              {expiresAt && (
                <WorkButton
                  variant="ghost"
                  isBusy={isPending(id)}
                  busy="Removing"
                  icon={<Trash2Icon />}
                  onClick={() => void removeEarlier({ id })}
                >
                  Remove earlier secret
                </WorkButton>
              )}
            </li>
          ))}
        </ul>
        {writeError && <p role="alert">{writeError.message}</p>}
        <div>
          <WorkButton isBusy={isPending()} busy="Working" icon={<RefreshCwIcon />} onClick={() => void makeNew()}>
            Create a new secret
          </WorkButton>
        </div>
        <SecretDialog secret={secret} onClose={() => setSecret(null)} />
      </CardContent>
    </Card>
  )
}
