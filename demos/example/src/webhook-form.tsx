// The form for where a webhook's events go and which ones, to add one and to change one.
import type { CloudflareQueueInput } from "@better-apps/queue-cloudflare"
import type { ShownDestination } from "@better-apps/webhooks/client"
import { Alert, AlertDescription, Checkbox, FieldError, FieldLegend, FieldSet } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { Form, InputField, RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { KeyRoundIcon } from "lucide-react"
import { useEffect, useId, useRef } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { SubmitButton } from "./submit-button"
import { isWebhookEvent, webhookEvents } from "./webhook-events"
import { problemWith } from "./webhook-parts"

type EventType = keyof typeof webhookEvents

const eventTypes = Object.keys(webhookEvents) as EventType[]

/** The fields that say where events go. The server can find something wrong with each. */
const placeFields = ["url", "accountId", "queueId", "apiToken"] as const

/** How to have events in a queue without giving anyone a token. */
const withoutToken =
  "https://github.com/betterapps-hq/better-apps/blob/main/packages/features/webhooks/docs/queues.md#without-a-token"

/** What someone says about a webhook: an address or a queue, and its events. */
export type WebhookInput = { events: EventType[] | ["*"] } & (
  | { url: string; queue?: undefined }
  | { queue: CloudflareQueueInput; url?: undefined }
)

interface WebhookFormProps {
  /** The one to change, or nothing for a new one. */
  webhook?: ShownDestination<App>
  /** Returns whether it was saved. */
  save(input: WebhookInput): Promise<boolean>
  /** Why the last one wasn't saved. */
  error: Error | null
  submit: string
  /** What the button says while it saves. */
  busy: string
}

export function WebhookForm({ webhook, save, error, submit, busy }: WebhookFormProps) {
  const fields = useRef<HTMLDivElement>(null)
  const eventsHint = useId()
  const form = useForm({
    defaultValues: {
      place: webhook?.queue ? "queue" : "address",
      url: webhook?.url ?? "",
      accountId: webhook?.queue?.accountId ?? "",
      queueId: webhook?.queue?.queueId ?? "",
      apiToken: "",
      scope: !webhook || webhook.events.includes("*") ? "all" : "some",
      events: webhook?.events.filter(isWebhookEvent) ?? []
    },
    onSubmit: async ({ value, formApi }) => {
      const events: WebhookInput["events"] = value.scope === "all" ? ["*"] : value.events
      const [accountId, queueId, apiToken] = [value.accountId.trim(), value.queueId.trim(), value.apiToken.trim()]
      const isSaved = await save(
        value.place === "queue"
          ? { queue: { type: "cloudflareQueues", accountId, queueId, apiToken }, events }
          : { url: value.url.trim(), events }
      )
      if (!isSaved) {
        return
      }
      if (webhook) {
        // Nobody needs to see that a token was typed here.
        formApi.setFieldValue("apiToken", "")
      } else {
        formApi.reset()
      }
    }
  })
  const wrong = placeFields.find((name) => problemWith(error, name))
  // The reason stays beside its field until someone changes it.
  useEffect(() => {
    if (wrong) {
      const problem = problemWith(error, wrong)
      form.setFieldMeta(wrong, (meta) => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: problem } }))
      fields.current?.querySelector<HTMLElement>(`[name="${wrong}"]`)?.focus()
    }
  }, [error, wrong, form])
  const { place, scope } = useStore(form.store, ({ values }) => values)

  return (
    <Form form={form} className="stack">
      <div className="stack" ref={fields}>
        {!webhook && (
          <RadioGroupField
            form={form}
            name="place"
            label="Send events to"
            items={[
              { value: "address", label: "An address" },
              { value: "queue", label: "A Cloudflare queue" }
            ]}
          />
        )}
        {place === "address" ? (
          <InputField
            form={form}
            name="url"
            label="Address"
            type="url"
            required
            placeholder="https://example.com/webhooks"
            autoComplete="off"
            spellCheck={false}
            hint={
              webhook
                ? "Your system gets a POST request here for each event."
                : "Your system gets a POST request here for each event. We’ll show you a secret to check that it’s from us."
            }
            validators={{ onSubmit: z.string().trim().min(1, "Enter an address.") }}
          />
        ) : (
          <>
            {!webhook && (
              <p className="muted webhook-note">
                If you’d rather not give us an API token, put a small Worker of your own in front of the queue and add
                its address instead.{" "}
                <a href={withoutToken} target="_blank" rel="noreferrer" className="text-link">
                  Set up a Worker for your queue
                </a>
              </p>
            )}
            <InputField
              form={form}
              name="accountId"
              label="Account ID"
              required
              autoComplete="off"
              spellCheck={false}
              validators={{ onSubmit: z.string().trim().min(1, "Enter your Cloudflare account ID.") }}
            />
            <InputField
              form={form}
              name="queueId"
              label="Queue ID"
              required
              autoComplete="off"
              spellCheck={false}
              hint="It’s on the queue’s page at Cloudflare."
              validators={{ onSubmit: z.string().trim().min(1, "Enter the queue ID.") }}
            />
            <Alert>
              <KeyRoundIcon />
              <AlertDescription>
                This token can read, change and delete every queue in your Cloudflare account. Make one just for this,
                and give it only the Queues Edit permission. We store it encrypted, and never show it again.
              </AlertDescription>
            </Alert>
            <InputField
              form={form}
              name="apiToken"
              label={webhook ? "New API token" : "API token"}
              type="password"
              required={!webhook}
              autoComplete="off"
              {...(webhook && { hint: "Leave this empty to keep the token you have. Another queue needs a new one." })}
              {...(!webhook && { validators: { onSubmit: z.string().trim().min(1, "Enter an API token.") } })}
            />
          </>
        )}
        <RadioGroupField
          form={form}
          name="scope"
          label="Events"
          items={[
            { value: "all", label: "All events, including ones we add later" },
            { value: "some", label: "Only the ones you choose" }
          ]}
        />
        {scope === "some" && (
          <form.Field
            name="events"
            validators={{ onSubmit: z.array(z.custom<EventType>()).min(1, "Choose at least one event.") }}
          >
            {(field) => {
              const { value, meta } = field.state
              const [missing] = meta.errors
              return (
                <FieldSet aria-describedby={missing ? eventsHint : undefined}>
                  <FieldLegend variant="label">Send when</FieldLegend>
                  <div className="webhook-events">
                    {eventTypes.map((type) => (
                      <FormField
                        key={type}
                        label={webhookEvents[type]}
                        hint={<code>{type}</code>}
                        orientation="horizontal"
                        controlPosition="start"
                      >
                        {(control) => (
                          <Checkbox
                            {...control}
                            checked={value.includes(type)}
                            onCheckedChange={(isChosen) =>
                              field.handleChange(
                                eventTypes.filter((other) => (other === type ? isChosen : value.includes(other)))
                              )
                            }
                          />
                        )}
                      </FormField>
                    ))}
                  </div>
                  {missing && <FieldError id={eventsHint}>{missing.message}</FieldError>}
                </FieldSet>
              )
            }}
          </form.Field>
        )}
        {error && !wrong && <p role="alert">{error.message}</p>}
      </div>
      <div>
        <SubmitButton form={form} busy={busy}>
          {submit}
        </SubmitButton>
      </div>
    </Form>
  )
}
