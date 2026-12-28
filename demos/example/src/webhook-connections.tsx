// The systems that an organization connects, so they can say what happens there: its own Stripe account.
import type { ShownConnection } from "@better-apps/webhooks/client"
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
import { Link, useNavigate } from "@tanstack/react-router"
import { BanknoteIcon, PlusIcon } from "lucide-react"
import type { App } from "./app-types"
import { formatTime } from "./format"
import { useWebhookConnections } from "./webhook-hooks"
import { LoadError, Loading, WorkButton } from "./webhook-parts"

type Connection = ShownConnection<App>

/** The heading of the page of one connection. */
export const connectionHeadingId = "connection"

/** Whether the last thing that came in was refused. The refusal stays there after things work again. */
export const isRefused = ({ lastReceivedAt, lastRefusedAt }: Connection): boolean =>
  lastRefusedAt !== null && (lastReceivedAt === null || lastRefusedAt > lastReceivedAt)

/** How a connection is doing, in words, and the color that goes with it. */
function standingOf(connection: Connection) {
  if (!connection.hasSecret) {
    return { label: "Needs its secret", tone: "paused" }
  }
  if (isRefused(connection)) {
    return { label: "Not working", tone: "failing" }
  }
  return connection.lastReceivedAt
    ? { label: "Working", tone: "on" }
    : { label: "Nothing received yet", tone: "paused" }
}

export function ConnectionStatus({ connection }: { connection: Connection }) {
  const { label, tone } = standingOf(connection)
  return <span className={`status webhook-${tone}`}>{label}</span>
}

/** The accounts there are, and the button that connects one. */
export function WebhookConnections() {
  const { connections, create, state, error, refresh, isPending, writeError, hasMore, loadMore } =
    useWebhookConnections()
  const navigate = useNavigate()

  async function connect() {
    const made = await create({ source: "stripe" })
    if (made) {
      await navigate({
        to: "/settings/webhooks/connections/$connectionId",
        params: { connectionId: made.connection.id }
      })
      document.getElementById(connectionHeadingId)?.focus()
    }
  }

  if (state === "loading") {
    return <Loading what="connections" />
  }
  if (state === "error" && connections.length === 0) {
    return <LoadError error={error} onRetry={() => void refresh()} />
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Payments from Stripe</h2>
        </CardTitle>
        <CardDescription>We mark an invoice as paid when its payment comes in at your Stripe account.</CardDescription>
      </CardHeader>
      <CardContent className="stack">
        {connections.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BanknoteIcon />
              </EmptyMedia>
              <EmptyTitle>
                <h3>Stripe isn’t connected</h3>
              </EmptyTitle>
              <EmptyDescription>Connect it, and you don’t have to record those payments yourself.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="domains">
            {connections.map((connection) => (
              <li key={connection.id}>
                <ConnectionItem connection={connection} />
              </li>
            ))}
          </ul>
        )}
        {writeError && <p role="alert">{writeError.message}</p>}
        <div className="domain-actions">
          <WorkButton isBusy={isPending()} busy="Connecting" icon={<PlusIcon />} onClick={() => void connect()}>
            {connections.length === 0 ? "Connect Stripe" : "Connect another account"}
          </WorkButton>
          {hasMore && (
            <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
              Show more
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function ConnectionItem({ connection }: { connection: Connection }) {
  const headingId = `connection-${connection.id}`
  return (
    <article className="domain" aria-labelledby={headingId}>
      <div className="domain-head">
        <h3 id={headingId}>
          <Link
            to="/settings/webhooks/connections/$connectionId"
            params={{ connectionId: connection.id }}
            className="text-link"
          >
            Stripe
          </Link>
        </h3>
        <ConnectionStatus connection={connection} />
      </div>
      <p className="muted webhook-chosen">Added {formatTime(new Date(connection.createdAt))}</p>
    </article>
  )
}
