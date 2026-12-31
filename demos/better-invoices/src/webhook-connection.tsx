// One connected Stripe account: how it's doing, its address and secret, and what came in.
import type { Refusal } from "@better-apps/webhooks"
import type { ShownConnection } from "@better-apps/webhooks/client"
import { Button, Card, CardContent, CardHeader, CardTitle } from "@buildkitgg/shadcn"
import { Form, InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm } from "@tanstack/react-form"
import { useNavigate } from "@tanstack/react-router"
import { BetterAppsClientError } from "better-apps/client"
import { CopyIcon, Trash2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { copy } from "./copy"
import { formatTime } from "./format"
import { SubmitButton } from "./submit-button"
import { modals } from "./ui"
import { ConnectionStatus, isRefused } from "./webhook-connections"
import { useLiveWebhooks, useWebhookConnection } from "./webhook-hooks"
import {
  done,
  focusHeading,
  LoadError,
  Loading,
  problemWith,
  SecretList,
  webhooksHeadingId,
  WorkButton
} from "./webhook-parts"
import { WebhookReceived } from "./webhook-received"

type Connection = ShownConnection<App>

/** The page's content for a signed-in person. */
export function WebhookConnectionDetails({ connectionId }: { connectionId: string }) {
  useLiveWebhooks()
  const { connection, state, error, refresh } = useWebhookConnection(connectionId)
  const [isRemoved, setIsRemoved] = useState(false)
  const navigate = useNavigate()

  async function leave() {
    setIsRemoved(true)
    done("Stripe disconnected")
    await navigate({ to: "/settings/webhooks" })
    focusHeading(webhooksHeadingId)
  }

  // Whoever removed it doesn't need to hear that it isn't there anymore.
  if (isRemoved) {
    return null
  }
  if (state === "loading") {
    return <Loading what="this connection" />
  }
  if (!connection) {
    // The server doesn't say which of the two it is, so nobody learns what another organization has.
    return error instanceof BetterAppsClientError && error.code === "NOT_FOUND" ? (
      <p role="alert">We can’t find this connection. It was removed, or only your organization’s owner can see it.</p>
    ) : (
      <LoadError error={error} onRetry={() => void refresh()} />
    )
  }
  return (
    <div className="stack">
      <Overview connection={connection} onRemoved={() => void leave()} />
      <SetUp connection={connection} />
      <WebhookReceived connectionId={connectionId} />
    </div>
  )
}

/** Why the last thing that came in was refused, and what to do about it. */
const refusals: Record<Refusal, string> = {
  NO_SECRET: "Stripe already sent something, but we can’t check it without the secret. Stripe will send it again.",
  WRONG_SIGNATURE:
    "The last thing we got wasn’t signed with this secret, so we didn’t use it. Copy the signing secret from Stripe again.",
  MISSING_HEADERS: "The last thing we got wasn’t from Stripe, so we didn’t use it.",
  TOO_OLD: "The last thing we got was more than 5 minutes old, so we didn’t use it. Stripe will send it again.",
  INVALID_BODY: "We couldn’t read the last thing we got, so we didn’t use it.",
  RATE_LIMITED: "Stripe sent more than we take in an hour. We’ll take more soon, and Stripe will send the rest again."
}

interface OverviewProps {
  connection: Connection
  onRemoved(): void
}

function Overview({ connection, onRemoved }: OverviewProps) {
  const { remove, isPending, writeError } = useWebhookConnection(connection.id)
  const { lastReceivedAt, lastRefusal } = connection

  async function disconnect() {
    const isSure = await modals.confirm({
      title: "Disconnect Stripe?",
      description:
        "We’ll stop recording its payments and delete what came in. Invoices stay as they are. You can’t undo this.",
      confirmLabel: "Disconnect Stripe"
    })
    if (isSure && (await remove())) {
      onRemoved()
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Connection</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="stack">
        <div className="domain-head">
          <ConnectionStatus connection={connection} />
          <WorkButton
            variant="ghost"
            isBusy={isPending()}
            busy="Working"
            icon={<Trash2Icon />}
            onClick={() => void disconnect()}
          >
            Disconnect
          </WorkButton>
        </div>
        {isRefused(connection) && lastRefusal && <p className="webhook-note">{refusals[lastRefusal]}</p>}
        {lastReceivedAt && <p className="muted webhook-note">Last received {formatTime(new Date(lastReceivedAt))}</p>}
        {writeError && <p role="alert">{writeError.message}</p>}
      </CardContent>
    </Card>
  )
}

/** What someone does in Stripe and here, in that order. It stays there, for when either of them changes. */
function SetUp({ connection }: { connection: Connection }) {
  const address = new URL(connection.path, window.location.origin).href
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{connection.hasSecret ? "Address and secret" : "Finish connecting Stripe"}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="webhook-steps">
          <li>
            <p>
              In Stripe, add a webhook destination for the event <code>payment_intent.succeeded</code>, with this
              address:
            </p>
            <div className="webhook-copy">
              <code>{address}</code>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Copy the address"
                onClick={() => void copy(address, "Address")}
              >
                <CopyIcon />
              </Button>
            </div>
          </li>
          <li>
            <div className="stack">
              <p>Stripe then shows a signing secret. Paste it here, so we know what’s really from Stripe.</p>
              <Secret connection={connection} />
            </div>
          </li>
          <li>
            <p>
              Add the invoice’s number to each payment’s metadata in Stripe, as <code>invoice</code>. For example,{" "}
              <code>INV-1009</code>.
            </p>
          </li>
        </ol>
      </CardContent>
    </Card>
  )
}

function Secret({ connection: { id, hasSecret } }: { connection: Connection }) {
  const { secrets, addSecret, removeSecret, isPending, writeError } = useWebhookConnection(id)
  const fields = useRef<HTMLDivElement>(null)
  const problem = problemWith(writeError, "secret")
  const form = useForm({
    defaultValues: { secret: "" },
    onSubmit: async ({ value: { secret }, formApi }) => {
      if (await addSecret({ secret: secret.trim() })) {
        done("Secret saved")
        formApi.reset()
      }
    }
  })
  // The reason stays beside the field until someone changes it.
  useEffect(() => {
    if (problem) {
      form.setFieldMeta("secret", (meta) => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: problem } }))
      fields.current?.querySelector("input")?.focus()
    }
  }, [problem, writeError, form])

  async function removeEarlier(earlier: { id: string }) {
    const isSure = await modals.confirm({
      title: "Remove the earlier secret?",
      description: "We’ll refuse anything that Stripe still signs with it.",
      confirmLabel: "Remove secret"
    })
    if (isSure && (await removeSecret(earlier))) {
      done("Secret removed")
      fields.current?.querySelector("input")?.focus()
    }
  }

  return (
    <>
      {hasSecret && (
        <SecretList secrets={secrets} isPending={isPending} onRemove={(earlier) => void removeEarlier(earlier)} />
      )}
      <Form form={form} className="stack">
        <div ref={fields}>
          <InputField
            form={form}
            name="secret"
            label={hasSecret ? "New signing secret" : "Signing secret"}
            type="password"
            required
            autoComplete="off"
            placeholder="whsec_…"
            {...(hasSecret && { hint: "After you replace it, the one you have now works for 24 more hours." })}
            validators={{ onSubmit: z.string().trim().min(1, "Paste the secret.") }}
          />
        </div>
        {writeError && !problem && <p role="alert">{writeError.message}</p>}
        <div>
          <SubmitButton form={form} busy="Saving secret" variant={hasSecret ? "outline" : "default"}>
            {hasSecret ? "Replace secret" : "Save secret"}
          </SubmitButton>
        </div>
      </Form>
    </>
  )
}
