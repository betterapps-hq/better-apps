import type { CloudflareQueueInput } from "@better-apps/queue-cloudflare"
// What the form for a webhook asks about a queue, for each service where it can be.
import type { AmazonSqsInput, AmazonSqsSetup } from "@better-apps/queue-sqs"
import { describeRole } from "@better-apps/queue-sqs/client"
import type { ShownQueueType } from "@better-apps/webhooks/client"
import {
  Button,
  buttonVariants,
  cn,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  FieldDescription,
  FieldLegend,
  FieldSet
} from "@buildkitgg/shadcn"
import { InputField, RadioGroupField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { ChevronDownIcon, CopyIcon, ExternalLinkIcon } from "lucide-react"
import type { ReactNode } from "react"
import { z } from "zod"
import type { App } from "./app-types"
import { ChoiceCard } from "./choice-card"
import { copy } from "./copy"
import { queueServices, type QueueType } from "./queue-services"

/** The fields about a queue. Each service uses its own. */
export interface QueueValues {
  queueType: QueueType
  queueUrl: string
  roleArn: string
  accountId: string
  queueId: string
  apiToken: string
}

/** The fields that the server can find something wrong with. */
export const queueFieldNames = ["queueUrl", "roleArn", "accountId", "queueId", "apiToken"] as const

export type QueueInput = AmazonSqsInput | CloudflareQueueInput

/** What was filled in for the service that someone chose. */
export const toQueueInput = ({ queueType, ...values }: QueueValues): QueueInput =>
  queueType === "amazonSqs"
    ? { type: queueType, queueUrl: values.queueUrl.trim(), roleArn: values.roleArn.trim() }
    : {
        type: queueType,
        accountId: values.accountId.trim(),
        queueId: values.queueId.trim(),
        apiToken: values.apiToken.trim()
      }

/** How to have events in a queue at Cloudflare without giving anyone a token. */
const withoutToken =
  "https://github.com/betterapps-hq/better-apps/blob/main/packages/features/webhooks/docs/queues.md#without-a-token"

const filledIn = (message: string) => ({ onSubmit: z.string().trim().min(1, message) })

interface QueueFieldsProps {
  form: FormWithValues<QueueValues>
  /** What's filled in now. */
  values: QueueValues
  /** The services that the app offers. */
  queueTypes: readonly ShownQueueType<App>[]
  /** Whether it's a new one, so its service can still be chosen. */
  isNew: boolean
  /** Shows what's wrong with a field, and goes there. */
  onProblem(field: (typeof queueFieldNames)[number], message: string): void
}

export function QueueFields({ form, values, queueTypes, isNew, onProblem }: QueueFieldsProps) {
  const { queueType, queueUrl } = values
  const { name, logo } = queueServices[queueType]
  const isChoice = isNew && queueTypes.length > 1
  const legend = !isChoice && (
    <FieldLegend variant="label" className="webhook-place">
      {logo}
      {name}
    </FieldLegend>
  )
  const setup = queueTypes.find((offered) => offered.type === "amazonSqs")
  return (
    <>
      {isChoice && (
        <RadioGroupField form={form} name="queueType" label="Where is your queue?" className="queue-services">
          {queueTypes.map(({ type }) => (
            <ChoiceCard key={type} value={type} title={queueServices[type].name} logo={queueServices[type].logo} />
          ))}
        </RadioGroupField>
      )}
      {queueType === "amazonSqs" ? (
        <AmazonFields
          form={form}
          legend={legend}
          queueUrl={queueUrl}
          setup={setup}
          isNew={isNew}
          onNoQueue={() => onProblem("queueUrl", "Enter the URL of a standard queue first.")}
        />
      ) : (
        <CloudflareFields form={form} legend={legend} isNew={isNew} />
      )}
    </>
  )
}

interface ServiceFieldsProps {
  form: FormWithValues<QueueValues>
  /** The service's name, when it isn't above the fields already. */
  legend: ReactNode
  isNew: boolean
}

interface AmazonFieldsProps extends ServiceFieldsProps {
  queueUrl: string
  /** What the role needs to know, unless the app no longer offers Amazon. */
  setup: AmazonSqsSetup | undefined
  onNoQueue(): void
}

function AmazonFields({ form, legend, queueUrl, setup, isNew, onNoQueue }: AmazonFieldsProps) {
  return (
    <>
      <FieldSet className="webhook-fields">
        {legend}
        <InputField
          form={form}
          name="queueUrl"
          label="Queue URL"
          type="url"
          required
          autoComplete="off"
          spellCheck={false}
          hint="It’s on the queue’s page at Amazon."
          validators={filledIn("Enter the queue URL.")}
        />
      </FieldSet>
      <FieldSet>
        <FieldLegend variant="label">Let us send to this queue</FieldLegend>
        <FieldDescription>
          {isNew
            ? "Create a role in your AWS account that can only send to this queue. You don’t have to give us a key."
            : "We use a role in your AWS account that can only send to this queue. Another queue needs a role of its own."}
        </FieldDescription>
        {setup && <RoleSetup queueUrl={queueUrl} setup={setup} onNoQueue={onNoQueue} />}
        <InputField
          form={form}
          name="roleArn"
          label="Role ARN"
          required
          autoComplete="off"
          spellCheck={false}
          hint={
            setup?.templateUrl
              ? "Amazon shows it under Outputs when the role is ready."
              : "It’s at the top of the role’s page at Amazon."
          }
          validators={filledIn("Enter the role ARN.")}
        />
      </FieldSet>
    </>
  )
}

interface RoleSetupProps {
  queueUrl: string
  setup: AmazonSqsSetup
  onNoQueue(): void
}

/** The ways to create the role: at Amazon with everything filled in, when the app has a template for it, or by hand. */
function RoleSetup({ queueUrl, setup, onNoQueue }: RoleSetupProps) {
  const role = describeRole(queueUrl, setup)
  const byHand = (
    <div className="stack">
      <p className="webhook-note">
        In IAM, create a role that another AWS account can use, with these two values. Then add the permission policy to
        it.
      </p>
      <dl className="queue-setup">
        <SetupValue label="Our AWS account" what="AWS account" value={setup.accountId} />
        <SetupValue label="External ID" what="External ID" value={setup.externalId} />
        <SetupValue label="Permission policy" what="Permission policy" value={role?.permissionPolicy ?? null}>
          {role ? "Allows only sqs:SendMessage, on this queue" : "Enter the queue URL first."}
        </SetupValue>
      </dl>
    </div>
  )
  if (!setup.templateUrl) {
    return byHand
  }
  const label = (
    <>
      Create the role at Amazon
      <ExternalLinkIcon />
    </>
  )
  return (
    <Collapsible className="stack">
      <div className="webhook-buttons">
        {role?.createUrl ? (
          <a
            href={role.createUrl}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {label}
          </a>
        ) : (
          <Button type="button" variant="outline" onClick={onNoQueue}>
            {label}
          </Button>
        )}
        <CollapsibleTrigger className={buttonVariants({ variant: "ghost", className: "queue-by-hand" })}>
          Set it up yourself
          <ChevronDownIcon />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>{byHand}</CollapsibleContent>
    </Collapsible>
  )
}

interface SetupValueProps {
  label: string
  /** What the button says it copies. */
  what: string
  /** What the button copies, or null while there's nothing yet. */
  value: string | null
  /** What to show instead of the value. */
  children?: ReactNode
}

const SetupValue = ({ label, what, value, children }: SetupValueProps) => (
  <div>
    <dt>{label}</dt>
    <dd className="webhook-copy">
      {children ? <span>{children}</span> : <code>{value}</code>}
      {value !== null && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Copy ${what}`}
          onClick={() => void copy(value, what)}
        >
          <CopyIcon />
        </Button>
      )}
    </dd>
  </div>
)

const CloudflareFields = ({ form, legend, isNew }: ServiceFieldsProps) => (
  <>
    <FieldSet className="webhook-fields">
      {legend}
      <InputField
        form={form}
        name="accountId"
        label="Account ID"
        required
        autoComplete="off"
        spellCheck={false}
        validators={filledIn("Enter your Cloudflare account ID.")}
      />
      <InputField
        form={form}
        name="queueId"
        label="Queue ID"
        required
        autoComplete="off"
        spellCheck={false}
        hint="It’s on the queue’s page at Cloudflare."
        validators={filledIn("Enter the queue ID.")}
      />
    </FieldSet>
    <FieldSet>
      <FieldLegend variant="label">Let us send to your queue</FieldLegend>
      <FieldDescription>
        Create an API token with only the Queues Edit permission. Make one just for this: it can read, change, and
        delete every queue in your account.
      </FieldDescription>
      <InputField
        form={form}
        name="apiToken"
        label={isNew ? "API token" : "New API token"}
        type="password"
        required={isNew}
        autoComplete="off"
        hint={
          isNew
            ? "We store it encrypted, and never show it again."
            : "Leave this empty to keep the token you have. Another queue needs a new one."
        }
        {...(isNew && { validators: filledIn("Enter an API token.") })}
      />
      {isNew && (
        <p className="muted webhook-note">
          Rather not give us a token?{" "}
          <a href={withoutToken} target="_blank" rel="noreferrer" className="text-link">
            Put a small Worker in front of your queue
          </a>
        </p>
      )}
    </FieldSet>
  </>
)
