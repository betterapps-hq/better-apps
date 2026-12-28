// The form for a webhook's address and events, to add one and to change one.
import type { ShownDestination } from "@better-apps/webhooks/client"
import { Checkbox, FieldError, FieldLegend, FieldSet } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { Form, InputField, RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { BetterAppsClientError } from "better-apps/client"
import { useEffect, useId, useRef } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { SubmitButton } from "./submit-button"
import { isWebhookEvent, webhookEvents } from "./webhook-events"

type EventType = keyof typeof webhookEvents

const eventTypes = Object.keys(webhookEvents) as EventType[]

/** What someone says about a webhook. */
export interface WebhookInput {
  url: string
  events: EventType[] | ["*"]
}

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

/** Whether the server refused the address, so the reason goes beside it. */
const isAboutUrl = (error: Error | null) =>
  error instanceof BetterAppsClientError && error.issues?.[0]?.path?.[0] === "url"

export function WebhookForm({ webhook, save, error, submit, busy }: WebhookFormProps) {
  const fields = useRef<HTMLDivElement>(null)
  const eventsHint = useId()
  const form = useForm({
    defaultValues: {
      url: webhook?.url ?? "",
      scope: !webhook || webhook.events.includes("*") ? "all" : "some",
      events: webhook?.events.filter(isWebhookEvent) ?? []
    },
    onSubmit: async ({ value: { url, scope, events }, formApi }) => {
      const isSaved = await save({ url: url.trim(), events: scope === "all" ? ["*"] : events })
      if (isSaved && !webhook) {
        formApi.reset()
      }
    }
  })
  // The reason stays beside the address until someone changes it.
  useEffect(() => {
    if (error && isAboutUrl(error)) {
      form.setFieldMeta("url", (meta) => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: error.message } }))
      fields.current?.querySelector("input")?.focus()
    }
  }, [error, form])
  const scope = useStore(form.store, ({ values }) => values.scope)

  return (
    <Form form={form} className="stack">
      <div className="stack" ref={fields}>
        <InputField
          form={form}
          name="url"
          label="Address"
          type="url"
          required
          placeholder="https://example.com/webhooks"
          autoComplete="off"
          spellCheck={false}
          hint="Your system gets a POST request here for each event."
          validators={{ onSubmit: z.string().trim().min(1, "Enter an address.") }}
        />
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
              const [problem] = meta.errors
              return (
                <FieldSet aria-describedby={problem ? eventsHint : undefined}>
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
                  {problem && <FieldError id={eventsHint}>{problem.message}</FieldError>}
                </FieldSet>
              )
            }}
          </form.Field>
        )}
        {error && !isAboutUrl(error) && <p role="alert">{error.message}</p>}
      </div>
      <div>
        <SubmitButton form={form} busy={busy}>
          {submit}
        </SubmitButton>
      </div>
    </Form>
  )
}
