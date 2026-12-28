// The form for a webhook: its name, where its events go and which ones, to add one and to change one.
import type { CloudflareQueueInput } from "@better-apps/queue-cloudflare"
import type { ShownDestination } from "@better-apps/webhooks/client"
import { Card, CardContent, Checkbox, FieldDescription, FieldError, FieldLegend, FieldSet } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { Form, InputField, RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { useEffect, useId, useRef, type ReactNode } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { ChoiceCard } from "./choice-card"
import { CloudflareLogo } from "./cloudflare-logo"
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

/** What someone says about a webhook: its name, an address or a queue, and its events. */
export type WebhookInput = { name: string; events: EventType[] | ["*"] } & (
  | { url: string; queue?: undefined }
  | { queue: CloudflareQueueInput; url?: undefined }
)

interface WebhookFormProps {
  /** The one to change, or nothing for a new one. */
  webhook?: ShownDestination<App>
  save(input: WebhookInput): Promise<void>
  /** Why the last one wasn't saved. */
  error: Error | null
  /** Whether someone came to enter a new token, so the form starts there. */
  isForToken?: boolean
  submit: string
  /** What the button says while it saves. */
  busy: string
  /** The way out without saving. */
  cancel: ReactNode
}

export function WebhookForm({ webhook, save, error, isForToken = false, submit, busy, cancel }: WebhookFormProps) {
  const fields = useRef<HTMLDivElement>(null)
  const eventsHint = useId()
  const form = useForm({
    defaultValues: {
      name: webhook?.description ?? "",
      place: webhook?.queue ? "queue" : "address",
      url: webhook?.url ?? "",
      accountId: webhook?.queue?.accountId ?? "",
      queueId: webhook?.queue?.queueId ?? "",
      apiToken: "",
      scope: !webhook || webhook.events.includes("*") ? "all" : "some",
      events: webhook?.events.filter(isWebhookEvent) ?? []
    },
    onSubmit: async ({ value }) => {
      const [accountId, queueId, apiToken] = [value.accountId.trim(), value.queueId.trim(), value.apiToken.trim()]
      await save({
        name: value.name.trim(),
        events: value.scope === "all" ? ["*"] : value.events,
        ...(value.place === "queue"
          ? { queue: { type: "cloudflareQueues", accountId, queueId, apiToken } }
          : { url: value.url.trim() })
      })
    }
  })
  const wrong = placeFields.find((name) => problemWith(error, name))
  const focusField = (name: (typeof placeFields)[number]) =>
    fields.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus()
  // The reason stays beside its field until someone changes it.
  useEffect(() => {
    if (wrong) {
      const problem = problemWith(error, wrong)
      form.setFieldMeta(wrong, (meta) => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: problem } }))
      focusField(wrong)
    }
  }, [error, wrong, form])
  useEffect(() => {
    if (isForToken) {
      focusField("apiToken")
    }
  }, [isForToken])
  const { place, scope } = useStore(form.store, ({ values }) => values)

  return (
    <Card>
      <CardContent>
        <Form form={form} className="webhook-form">
          <div className="webhook-fields" ref={fields}>
            <InputField
              form={form}
              name="name"
              label="Name"
              maxLength={500}
              autoComplete="off"
              hint="It helps you tell your webhooks apart."
            />
            {!webhook && (
              <RadioGroupField form={form} name="place" label="Send events to">
                <ChoiceCard
                  value="address"
                  title="An address"
                  hint="We send each event to a web address. Right for most systems."
                />
                <ChoiceCard
                  value="queue"
                  title="A queue"
                  hint="We put each event in your queue at Cloudflare. Optional, for systems that read from one."
                />
              </RadioGroupField>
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
                <FieldSet className="webhook-fields">
                  <FieldLegend variant="label" className="webhook-place">
                    <CloudflareLogo />
                    Cloudflare Queues
                  </FieldLegend>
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
                </FieldSet>
                <FieldSet>
                  <FieldLegend variant="label">Let us send to your queue</FieldLegend>
                  <FieldDescription>
                    Create an API token with only the Queues Edit permission. Make one just for this: it can read,
                    change, and delete every queue in your account.
                  </FieldDescription>
                  <InputField
                    form={form}
                    name="apiToken"
                    label={webhook ? "New API token" : "API token"}
                    type="password"
                    required={!webhook}
                    autoComplete="off"
                    hint={
                      webhook
                        ? "Leave this empty to keep the token you have. Another queue needs a new one."
                        : "We store it encrypted, and never show it again."
                    }
                    {...(!webhook && { validators: { onSubmit: z.string().trim().min(1, "Enter an API token.") } })}
                  />
                  {!webhook && (
                    <p className="muted webhook-note">
                      Rather not give us a token?{" "}
                      <a href={withoutToken} target="_blank" rel="noreferrer" className="text-link">
                        Put a small Worker in front of your queue
                      </a>
                    </p>
                  )}
                </FieldSet>
              </>
            )}
            <div className="stack">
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
            </div>
            {error && !wrong && <p role="alert">{error.message}</p>}
          </div>
          <div className="webhook-buttons">
            <SubmitButton form={form} busy={busy}>
              {submit}
            </SubmitButton>
            {cancel}
          </div>
        </Form>
      </CardContent>
    </Card>
  )
}
