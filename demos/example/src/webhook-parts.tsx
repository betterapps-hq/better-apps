// What the list of webhooks and the page of each one share.
import type { ShownDelivery, ShownDestination } from "@better-apps/webhooks/client"
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Spinner,
  toast
} from "@buildkitgg/shadcn"
import { BetterAppsClientError } from "better-apps/client"
import { CopyIcon, Trash2Icon } from "lucide-react"
import type { ReactNode } from "react"
import type { App } from "./app-types"
import { copy } from "./copy"
import { formatTime } from "./format"

type Webhook = ShownDestination<App>

/** The heading of the page with all webhooks. */
export const webhooksHeadingId = "webhooks"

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

/** What a webhook is called: its address, or its queue. */
export const nameOf = ({ url, queue }: Pick<Webhook, "url" | "queue">): string =>
  url ?? `Cloudflare queue ${queue?.queueId}`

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
    <Button variant={variant} size="sm" aria-disabled={isBusy} onClick={() => !isBusy && onClick()}>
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

interface SecretDialogProps {
  /** The secret that was just made, or `null` when there's none to show. */
  secret: string | null
  onClose(): void
}

/** Shows a new secret, which nobody can read again. Only its own buttons close it. */
export function SecretDialog({ secret, onClose }: SecretDialogProps) {
  return (
    <Dialog open={secret !== null} onOpenChange={(isOpen) => !isOpen && onClose()} disablePointerDismissal>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save this secret</DialogTitle>
          <DialogDescription>
            Your system uses it to check that a request is from us. You can’t see it again after you close this.
          </DialogDescription>
        </DialogHeader>
        <code className="webhook-secret">{secret}</code>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Done</DialogClose>
          <Button onClick={() => void copy(secret ?? "", "Secret")}>
            <CopyIcon />
            Copy secret
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
