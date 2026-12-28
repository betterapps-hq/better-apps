// What the pages about webhooks share.
import type { ShownDelivery, ShownDestination } from "@better-apps/webhooks/client"
import { Button, Card, CardContent, Spinner, toast } from "@buildkitgg/shadcn"
import { BetterAppsClientError } from "better-apps/client"
import { CopyIcon, LinkIcon, Trash2Icon } from "lucide-react"
import type { ReactNode } from "react"
import type { App } from "./app-types"
import { CloudflareLogo } from "./cloudflare-logo"
import { copy } from "./copy"
import { formatAgo, formatTime } from "./format"
import { modals } from "./ui"

type Webhook = ShownDestination<App>

/** The heading of the page with all webhooks. */
export const webhooksHeadingId = "webhooks"

/** The heading of the page of one webhook. */
export const webhookHeadingId = "webhook"

/** Puts focus on a page's heading, when what had it is gone. */
export const focusHeading = (id: string): void => document.getElementById(id)?.focus()

/** What a webhook does now, in words, and the color that goes with it. */
function standingOf({ status, statusReason, failingSince }: Webhook) {
  switch (status) {
    case "enabled":
      return failingSince ? { label: "Failing", tone: "failing" } : { label: "On", tone: "on" }
    case "paused":
      return { label: "Paused", tone: statusReason ? "off" : "paused" }
    case "disabled":
      return { label: "Off", tone: "off" }
  }
}

export function WebhookStatus({ webhook }: { webhook: Webhook }) {
  const { label, tone } = standingOf(webhook)
  return <span className={`status webhook-${tone}`}>{label}</span>
}

/** Says that something worked, for a few seconds. */
export const done = (title: string): void => void toast.add({ title, timeout: 4000 })

/** What the server says is wrong with a field, so the reason goes beside it. */
export function problemWith(error: Error | null, field: string): string | null {
  const [issue] = (error instanceof BetterAppsClientError && error.issues) || []
  return issue?.path?.at(-1) === field ? issue.message : null
}

/** Where a webhook's events go, in a few words. */
const placeOf = ({ url, queue }: Webhook): string =>
  queue ? `Cloudflare Queues, queue ID ends in ${queue.queueId.slice(-4)}` : url.replace(/^https?:\/\/|\/$/g, "")

/** What a webhook is called: the name it was given, or where its events go. */
export const nameOf = (webhook: Webhook): string => webhook.description || placeOf(webhook)

/** Where a webhook's events go, with the logo of a queue's service. */
export function WebhookPlace({ webhook }: { webhook: Webhook }) {
  return (
    <span className="webhook-place">
      {webhook.queue ? <CloudflareLogo /> : <LinkIcon aria-hidden="true" />}
      <span>{placeOf(webhook)}</span>
    </span>
  )
}

/** How long ago something was, with the exact time for who points at it. */
export function Ago({ time }: { time: string }) {
  const moment = new Date(time)
  return (
    <time dateTime={time} title={formatTime(moment)} className="ago">
      {formatAgo(moment)}
    </time>
  )
}

type LastAttempt = NonNullable<ShownDelivery["lastAttempt"]>

const noAnswer: Record<NonNullable<LastAttempt["error"]>, string> = {
  TIMEOUT: "No answer in time",
  UNREACHABLE: "Couldn’t connect",
  BLOCKED_ADDRESS: "The address is on a private network",
  TOO_LARGE: "Too big for your queue"
}

/** How a try went, such as "Answered 503 in 85 ms". */
export function describeAttempt({ statusCode, error, durationMs }: LastAttempt): string {
  return statusCode === null ? noAnswer[error ?? "UNREACHABLE"] : `Answered ${statusCode} in ${durationMs} ms`
}

interface LoadingProps {
  what: string
}

export function Loading({ what }: LoadingProps) {
  return (
    <output className="muted domain-loading">
      <Spinner /> Loading {what}
    </output>
  )
}

interface LoadErrorProps {
  error: Error | null
  onRetry(): void
}

/** Why something isn't there, with a way to try again when that can help. */
export function LoadError({ error, onRetry }: LoadErrorProps) {
  if (error instanceof BetterAppsClientError && error.code === "FORBIDDEN") {
    return <OnlyOwners />
  }
  return (
    <Card>
      <CardContent className="stack">
        <p role="alert">{error?.message ?? "The webhooks couldn’t load."}</p>
        <div>
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** Why one webhook isn't there. The server doesn't say which, so nobody learns what another organization has. */
export function NoWebhook({ error, onRetry }: LoadErrorProps) {
  return error instanceof BetterAppsClientError && error.code === "NOT_FOUND" ? (
    <p role="alert">We can’t find this webhook. It was removed, or only your organization’s owner can see it.</p>
  ) : (
    <LoadError error={error} onRetry={onRetry} />
  )
}

export const OnlyOwners = () => <p className="muted">Only your organization’s owner can manage webhooks.</p>

interface WorkButtonProps {
  onClick(): void
  isBusy: boolean
  /** What it says while it works. */
  busy: string
  icon?: ReactNode
  variant?: "default" | "outline" | "ghost"
  children: ReactNode
}

/** A button that works once at a time. It keeps focus meanwhile. */
export function WorkButton({ onClick, isBusy, busy, icon, variant = "outline", children }: WorkButtonProps) {
  return (
    <Button variant={variant} aria-disabled={isBusy} onClick={() => !isBusy && onClick()}>
      {isBusy ? <Spinner /> : icon}
      {isBusy ? busy : children}
    </Button>
  )
}

interface SecretListProps {
  /** The newest first. Only an earlier one has a time when it ends. */
  secrets: { id: string; createdAt: string; expiresAt: string | null }[]
  isPending(id: string): boolean
  onRemove(earlier: { id: string }): void
}

/** The secrets that count now. An earlier one can end sooner. */
export function SecretList({ secrets, isPending, onRemove }: SecretListProps) {
  return (
    <ul className="webhook-secrets">
      {secrets.map(({ id, createdAt, expiresAt }) => (
        <li key={id}>
          <span>
            Secret created {formatTime(new Date(createdAt))}
            {expiresAt && <span className="muted">, works until {formatTime(new Date(expiresAt))}</span>}
          </span>
          {expiresAt && (
            <WorkButton
              variant="ghost"
              isBusy={isPending(id)}
              busy="Removing"
              icon={<Trash2Icon />}
              onClick={() => onRemove({ id })}
            >
              Remove earlier secret
            </WorkButton>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Shows a new secret, which nobody can read again. Only its own buttons close it. */
export function showSecret(secret: string): void {
  void modals.open({
    title: "Save this secret",
    description: "Your system uses it to check that a request is from us. You can’t see it again after you close this.",
    body: <code className="webhook-secret">{secret}</code>,
    dismissible: false,
    footer: {
      component: ({ controls }) => (
        <>
          <Button variant="outline" onClick={() => controls.close()}>
            Done
          </Button>
          <Button onClick={() => void copy(secret, "Secret")}>
            <CopyIcon />
            Copy secret
          </Button>
        </>
      )
    }
  })
}
