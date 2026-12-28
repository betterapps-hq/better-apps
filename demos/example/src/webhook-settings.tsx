// An organization's webhooks: add one, see how each is doing, and connect a system that sends some itself.
import type { ShownDestination } from "@better-apps/webhooks/client"
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { WebhookIcon } from "lucide-react"
import { useState } from "react"
import type { App } from "./app-types"
import { WebhookConnections } from "./webhook-connections"
import { WebhookForm, type WebhookInput } from "./webhook-form"
import { useWebhookDestinations } from "./webhook-hooks"
import { LoadError, Loading, OnlyOwners, SecretDialog, WebhookStatus } from "./webhook-parts"

/** The page's content for a signed-in person: the form to add a webhook, and the ones there are. */
export function WebhookSettings() {
  const webhooks = useWebhookDestinations()
  const { destinations, canManage, state, error, refresh, hasMore, loadMore } = webhooks
  const [secret, setSecret] = useState<string | null>(null)
  if (state === "loading") {
    return <Loading what="webhooks" />
  }
  if (canManage === false) {
    return <OnlyOwners />
  }
  if (state === "error" && destinations.length === 0) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }

  async function add(input: WebhookInput) {
    const made = await webhooks.create(input)
    setSecret(made?.secret.value ?? null)
    return made !== null
  }

  return (
    <div className="stack">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Add a webhook</h2>
          </CardTitle>
          <CardDescription>You’ll get a secret to check that requests are from us.</CardDescription>
        </CardHeader>
        <CardContent>
          <WebhookForm save={add} error={webhooks.writeError} submit="Add webhook" busy="Adding webhook" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Your webhooks</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="stack">
          {destinations.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <WebhookIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <h3>No webhooks yet</h3>
                </EmptyTitle>
                <EmptyDescription>Add the address of a system that should know about your invoices.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="domains">
              {destinations.map((webhook) => (
                <li key={webhook.id}>
                  <WebhookItem webhook={webhook} />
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
      <WebhookConnections />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  )
}

function WebhookItem({ webhook }: { webhook: ShownDestination<App> }) {
  const headingId = `webhook-${webhook.id}`
  return (
    <article className="domain" aria-labelledby={headingId}>
      <div className="domain-head">
        <h3 id={headingId} className="webhook-address">
          <Link to="/settings/webhooks/$destinationId" params={{ destinationId: webhook.id }} className="text-link">
            {webhook.url}
          </Link>
        </h3>
        <WebhookStatus webhook={webhook} />
      </div>
      <p className="muted webhook-chosen">{webhook.events.includes("*") ? "All events" : webhook.events.join(", ")}</p>
    </article>
  )
}
