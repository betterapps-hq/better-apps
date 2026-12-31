import { FieldError, FieldLegend, FieldSet } from "@buildkitgg/shadcn"
import { CheckboxField, InputField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { checkGiven } from "../fields/checks"
import { momentsOf, type Ticked } from "./moments"

/** An address as someone types it, with `https://` in front when they left that out, or `null` when it isn't one. */
export function readAddress(typed: string): string | null {
  const address = typed.trim()
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(address) ? address : `https://${address}`
  return URL.canParse(url) ? url : null
}

const example = "https://example.com/webhooks"

/** Where an app wants its copies. What it can't be, such as an address inside a network, is for the server to say. */
export function AddressInput<TValues extends { url: string }>({ form }: { form: FormWithValues<TValues> }) {
  return (
    <InputField
      form={form as unknown as FormWithValues<{ url: string }>}
      name="url"
      label="Address"
      hint="The other app gives you this."
      placeholder={example}
      type="url"
      inputMode="url"
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={2048}
      validators={{
        onSubmit: checkGiven("Enter the address the other app gives you.", ({ value }) =>
          readAddress(value) ? undefined : `Enter a full address, such as ${example}.`
        )
      }}
    />
  )
}

/** What a queue at Cloudflare is found and let into with. */
export interface QueueDetails {
  accountId: string
  queueId: string
  apiToken: string
}

export const noQueue: QueueDetails = { accountId: "", queueId: "", apiToken: "" }

interface QueueInputsProps<TValues extends QueueDetails> {
  form: FormWithValues<TValues>
  /** Whether it has a token already, which stays when the field is left empty. */
  hasToken?: boolean
}

/** A queue at Cloudflare, and the token that lets Better Forms put copies in it. */
export function QueueInputs<TValues extends QueueDetails>({
  form: anyForm,
  hasToken = false
}: QueueInputsProps<TValues>) {
  const form = anyForm as unknown as FormWithValues<QueueDetails>
  const asTyped = { autoComplete: "off", autoCapitalize: "none", spellCheck: false } as const
  const token =
    "Give it only the Queues Edit permission, and make one just for this. It can read, change and delete every queue in your account."
  return (
    <>
      <div className="queue-ids">
        <InputField
          form={form}
          name="accountId"
          label="Account ID"
          {...asTyped}
          validators={{ onSubmit: checkGiven("Copy the account ID from Cloudflare.") }}
        />
        <InputField
          form={form}
          name="queueId"
          label="Queue ID"
          {...asTyped}
          validators={{ onSubmit: checkGiven("Copy the queue ID from Cloudflare.") }}
        />
      </div>
      <InputField
        form={form}
        name="apiToken"
        label="API token"
        type="password"
        hint={hasToken ? `Leave it empty to keep the one you gave us. ${token}` : token}
        {...asTyped}
        {...(hasToken ? {} : { validators: { onSubmit: checkGiven("Copy the API token from Cloudflare.") } })}
      />
    </>
  )
}

export function NameInput<TValues extends { name: string }>({ form }: { form: FormWithValues<TValues> }) {
  return (
    <InputField
      form={form as unknown as FormWithValues<{ name: string }>}
      name="name"
      label="Name"
      placeholder="Repair calendar"
      autoComplete="off"
      maxLength={60}
      validators={{ onSubmit: checkGiven("Give the app a name your team knows.") }}
    />
  )
}

interface MomentInputsProps<TValues extends Ticked> {
  form: FormWithValues<TValues>
  /** Whether the app hears from every form. */
  isForAll: boolean
  /** Whether someone tried to go on without any of them. */
  isMissing: boolean
}

/** When the app hears from the form, or from any of them. */
export function MomentInputs<TValues extends Ticked>({ form, isForAll, isMissing }: MomentInputsProps<TValues>) {
  return (
    <FieldSet className="moments">
      <FieldLegend variant="label">Tell the app when</FieldLegend>
      {momentsOf(isForAll).map(({ key, label }) => (
        <CheckboxField key={key} form={form as unknown as FormWithValues<Ticked>} name={key} label={label} />
      ))}
      {isMissing && <FieldError role="alert">Choose at least one.</FieldError>}
    </FieldSet>
  )
}
