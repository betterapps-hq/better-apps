// The form for a webhook: its name, where its events go and which ones, to add one and to change one.
import type { ShownDestination, ShownQueueType } from "@better-apps/webhooks/client"
import { Card, CardContent, Checkbox, FieldError, FieldLegend, FieldSet } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { Form, InputField, RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { useCallback, useEffect, useId, useRef, type ReactNode } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { ChoiceCard } from "./choice-card"
import { QueueFields, queueFieldNames, toQueueInput, type QueueInput, type QueueValues } from "./queue-fields"
import { nameCompanies } from "./queue-services"
import { SubmitButton } from "./submit-button"
import { isWebhookEvent, webhookEvents } from "./webhook-events"
import { problemWith } from "./webhook-parts"

type EventType = keyof typeof webhookEvents

const eventTypes = Object.keys(webhookEvents) as EventType[]

/** The fields that say where events go. The server can find something wrong with each. */
const placeFields = ["url", ...queueFieldNames] as const

/** The field of each service that lets us send to a queue. */
const accessFields = '[name="roleArn"], [name="connectionString"], [name="apiToken"]'

/** What someone says about a webhook: its name, an address or a queue, and its events. */
export type WebhookInput = { name: string; events: EventType[] | ["*"] } & (
  | { url: string; queue?: undefined }
  | { queue: QueueInput; url?: undefined }
)

interface WebhookValues extends QueueValues {
  name: string
  place: string
  url: string
  scope: string
  events: EventType[]
}

/** What the form starts with: the webhook as it is, or nothing yet. */
function toValues(
  webhook: ShownDestination<App> | undefined,
  [offered]: readonly ShownQueueType<App>[]
): WebhookValues {
  const queue = webhook?.queue
  return {
    name: webhook?.description ?? "",
    place: queue ? "queue" : "address",
    url: webhook?.url ?? "",
    queueType: queue?.type ?? offered?.type ?? "cloudflareQueues",
    queueUrl: "",
    roleArn: "",
    accountId: "",
    queueId: "",
    ...queue,
    connectionString: "",
    apiToken: "",
    scope: !webhook || webhook.events.includes("*") ? "all" : "some",
    events: webhook?.events.filter(isWebhookEvent) ?? []
  }
}

interface WebhookFormProps {
  /** The one to change, or nothing for a new one. */
  webhook?: ShownDestination<App>
  /** The kinds of queue that the app offers. */
  queueTypes: readonly ShownQueueType<App>[]
  save(input: WebhookInput): Promise<void>
  /** Why the last one wasn't saved. */
  error: Error | null
  /** Whether someone came because a queue stopped letting us in, so the form starts with what does that. */
  isForAccess?: boolean
  submit: string
  /** What the button says while it saves. */
  busy: string
  /** The way out without saving. */
  cancel: ReactNode
}

export function WebhookForm({
  webhook,
  queueTypes,
  save,
  error,
  isForAccess = false,
  submit,
  busy,
  cancel
}: WebhookFormProps) {
  const fields = useRef<HTMLDivElement>(null)
  const eventsHint = useId()
  const form = useForm({
    defaultValues: toValues(webhook, queueTypes),
    onSubmit: async ({ value }) =>
      save({
        name: value.name.trim(),
        events: value.scope === "all" ? ["*"] : value.events,
        ...(value.place === "queue" ? { queue: toQueueInput(value) } : { url: value.url.trim() })
      })
  })
  const wrong = placeFields.find((name) => problemWith(error, name))
  /** Puts what's wrong beside its field, where it stays until someone changes that, and goes there. */
  const showProblem = useCallback(
    (name: (typeof placeFields)[number], problem: string | null) => {
      form.setFieldMeta(name, (meta) => ({
        ...meta,
        isTouched: true,
        errorMap: { ...meta.errorMap, onSubmit: problem }
      }))
      fields.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus()
    },
    [form]
  )
  useEffect(() => {
    if (wrong) {
      showProblem(wrong, problemWith(error, wrong))
    }
  }, [error, wrong, showProblem])
  useEffect(() => {
    if (isForAccess) {
      fields.current?.querySelector<HTMLElement>(accessFields)?.focus()
    }
  }, [isForAccess])
  const values = useStore(form.store, (state) => state.values)
  const { place, scope } = values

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
            {!webhook && queueTypes.length > 0 && (
              <RadioGroupField form={form} name="place" label="Send events to">
                <ChoiceCard
                  value="address"
                  title="An address"
                  hint="We send each event to a web address. Right for most systems."
                />
                <ChoiceCard
                  value="queue"
                  title="A queue"
                  hint={`We put each event in your queue at ${nameCompanies(queueTypes)}. Optional, for systems that read from one.`}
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
              <QueueFields
                form={form}
                values={values}
                queueTypes={queueTypes}
                queue={webhook?.queue ?? null}
                onProblem={showProblem}
              />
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
