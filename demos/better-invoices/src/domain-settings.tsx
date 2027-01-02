// An organization's domains settings: add a subdomain or a custom domain, see the DNS records a custom domain needs and
// whether the last check found them, check again, choose the primary domain and remove domains.
import type { Domain, DomainStatus } from "@better-apps/domains/query"
import { domainsRepository } from "@better-apps/domains/react"
import {
  Badge,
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
  EmptyTitle,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  Spinner,
  toast
} from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { Form, FormError, RadioGroupField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm, useStore } from "@tanstack/react-form"
import { BetterAppsClientError } from "better-apps/client"
import { CopyIcon, GlobeIcon, RefreshCwIcon, StarIcon, Trash2Icon } from "lucide-react"
import { useRef, type ChangeEvent } from "react"
import { z } from "zod"
import { copy } from "./copy"
import { formatTime } from "./format"
import { SubmitButton } from "./submit-button"
import { alerts, modals } from "./ui"

const statusLabels: Record<DomainStatus, string> = { pending: "Pending", active: "Ready", failed: "Failed" }

/** The heading of the list of domains. */
const listHeadingId = "your-domains"

/** Where alerts about domain changes show, above the list. */
const alertRegion = "domains"

/** Shows why a change failed until it's dismissed or the next change succeeds. */
function reportError(title: string, error: unknown) {
  alerts.error(
    { id: "domain-write", title, body: error instanceof Error ? error.message : "Try again in a moment." },
    alertRegion
  )
}

function done(title: string) {
  alerts.dismiss("domain-write", alertRegion)
  toast.add({ title, timeout: 4000 })
}

/** The page's content for a signed-in person: the form to add a domain for the owner, and the organization's domains. */
export function DomainSettings() {
  const { domains, list, state, error, calls, reload } = domainsRepository.views.useDomains()
  if (state === "loading") {
    return (
      <output className="muted domain-loading">
        <Spinner /> Loading domains
      </output>
    )
  }
  if (state === "error" || !list) {
    return (
      <Card>
        <CardContent className="stack">
          <p role="alert">{error?.message ?? "The domains couldn’t load."}</p>
          <div>
            <Button variant="outline" onClick={() => void reload().catch(() => undefined)}>
              Try again
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }
  return (
    <div className="stack">
      {list.canManage ? (
        <AddDomain subdomainZone={list.subdomainZone} customDomains={list.customDomains} />
      ) : (
        <p className="muted">Only your organization’s owner can add or change domains.</p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            {/* Focus lands here after a removal, since the removed domain's buttons are gone. */}
            <h2 id={listHeadingId} tabIndex={-1}>
              Your domains
            </h2>
          </CardTitle>
          <CardDescription>
            Links use the primary domain, or another ready domain while it isn’t ready. A domain is ready once its
            records are in place and its certificate is issued.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {domains.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <GlobeIcon />
                </EmptyMedia>
                <EmptyTitle>
                  <h3>No domains yet</h3>
                </EmptyTitle>
                <EmptyDescription>
                  {list.canManage
                    ? "Add a subdomain or a domain you own."
                    : "Your organization’s owner hasn’t added any."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="domains">
              {domains.map((domain) => (
                <li key={domain.id}>
                  <DomainItem domain={domain} canManage={list.canManage} call={calls[domain.id]} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

type Kind = "subdomain" | "custom"

interface AddDomainProps {
  subdomainZone: string | null
  customDomains: boolean
}

/** What's wrong with a field, from a schema's issue or the server's reason. */
const messageOf = ([first]: readonly (string | { message: string } | undefined)[]) =>
  first instanceof Object ? first.message : first

/** The reasons that are about what someone typed, which show beside it. */
const nameProblems = new Set(["INVALID_INPUT", "TAKEN"])

/** Adds a subdomain of the app's zone, or a domain the organization owns. */
function AddDomain({ subdomainZone, customDomains }: AddDomainProps) {
  const { mutateAsync: add } = domainsRepository.useAddDomain()
  const kinds: Kind[] = [
    ...(subdomainZone ? (["subdomain"] as const) : []),
    ...(customDomains ? (["custom"] as const) : [])
  ]
  const nameRef = useRef<HTMLInputElement>(null)
  const form = useForm({
    defaultValues: { kind: kinds[0] ?? "custom", name: "" },
    validators: {
      onSubmitAsync: async ({ value: { kind, name } }) => {
        try {
          const { domain } = await add(kind === "subdomain" ? { kind, label: name } : { kind, hostname: name })
          done(`${domain.hostname} added`)
          return undefined
        } catch (caught) {
          const reason = caught instanceof Error ? caught.message : "The domain couldn’t be added."
          const isAboutName = caught instanceof BetterAppsClientError && nameProblems.has(caught.code)
          return isAboutName ? { fields: { name: reason } } : reason
        }
      }
    },
    onSubmitInvalid: () => nameRef.current?.focus(),
    onSubmit: ({ value, formApi }) => formApi.reset({ ...value, name: "" })
  })
  const kind = useStore(form.store, ({ values }) => values.kind)

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Add a domain</h2>
        </CardTitle>
        <CardDescription>A subdomain is ready at once. A domain you own needs DNS records first.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form form={form} className="stack">
          {kinds.length > 1 && (
            <RadioGroupField
              form={form}
              name="kind"
              label="Kind of domain"
              className="domain-kinds"
              items={[
                { value: "subdomain", label: `Subdomain of ${subdomainZone}` },
                { value: "custom", label: "Domain you own" }
              ]}
              // What was wrong with a name of the last kind may be fine for this one.
              onChange={() => form.setFieldMeta("name", (meta) => ({ ...meta, errorMap: {} }))}
            />
          )}
          <form.Field
            name="name"
            validators={{
              onSubmit: z
                .string()
                .trim()
                .min(1, kind === "subdomain" ? "Enter a subdomain." : "Enter a domain.")
            }}
          >
            {(field) => (
              <FormField
                label={kind === "subdomain" ? "Subdomain" : "Domain"}
                required
                hint={
                  kind === "subdomain"
                    ? "Use letters, numbers and hyphens."
                    : "You’ll add DNS records where you manage the domain, and we’ll check for them."
                }
                error={messageOf(field.state.meta.errors)}
              >
                {(control) => {
                  const input = {
                    ...control,
                    ref: nameRef,
                    name: field.name,
                    value: field.state.value,
                    autoComplete: "off",
                    spellCheck: false,
                    onBlur: field.handleBlur,
                    onChange: (event: ChangeEvent<HTMLInputElement>) => field.handleChange(event.target.value)
                  }
                  return kind === "subdomain" ? (
                    <InputGroup>
                      <InputGroupInput {...input} placeholder="acme" />
                      <InputGroupAddon align="inline-end">
                        <InputGroupText>.{subdomainZone}</InputGroupText>
                      </InputGroupAddon>
                    </InputGroup>
                  ) : (
                    <Input {...input} placeholder="links.example.com" />
                  )
                }}
              </FormField>
            )}
          </form.Field>
          <FormError form={form} />
          <div>
            <SubmitButton form={form} busy="Adding domain">
              Add domain
            </SubmitButton>
          </div>
        </Form>
      </CardContent>
    </Card>
  )
}

interface DomainItemProps {
  domain: Domain
  canManage: boolean
  call: "check" | "remove" | "primary" | undefined
}

/** One domain: its status, the records a custom domain needs, and what the owner can do with it. */
function DomainItem({ domain, canManage, call }: DomainItemProps) {
  const { mutateAsync: check } = domainsRepository.useCheckDomain(domain.id)
  const { mutateAsync: remove } = domainsRepository.useRemoveDomain(domain.id)
  const { mutateAsync: setPrimary } = domainsRepository.useSetPrimaryDomain(domain.id)
  const { hostname } = domain
  const busy = call !== undefined
  const headingId = `domain-${domain.id}`
  // Focus moves to the heading when the button that was pressed goes away, such as Make primary once it's primary.
  const heading = useRef<HTMLHeadingElement>(null)

  async function checkNow() {
    try {
      const { domain: checked } = await check({ domainId: domain.id })
      done(checked.status === "active" ? `${hostname} is ready` : `Checked ${hostname}`)
    } catch (caught) {
      reportError(`${hostname} couldn’t be checked`, caught)
    }
  }

  async function makePrimary() {
    try {
      await setPrimary({ domainId: domain.id, primary: true })
      heading.current?.focus()
      done(`${hostname} is now the primary domain`)
    } catch (caught) {
      reportError(`${hostname} couldn’t be made primary`, caught)
    }
  }

  async function removeDomain() {
    const confirmed = await modals.confirm({
      title: `Remove ${hostname}?`,
      description: domain.primary
        ? "It’s the primary domain, so links will use another ready domain, or the app’s own address if none is ready, until you choose another."
        : "Links on it will stop working. You can add it again later.",
      confirmLabel: "Remove domain"
    })
    if (!confirmed) {
      return
    }
    try {
      await remove({ domainId: domain.id })
      document.getElementById(listHeadingId)?.focus()
      done(`${hostname} removed`)
    } catch (caught) {
      reportError(`${hostname} couldn’t be removed`, caught)
    }
  }

  return (
    <article className="domain" aria-labelledby={headingId}>
      <div className="domain-head">
        <div className="domain-title">
          <h3 id={headingId} ref={heading} tabIndex={-1}>
            {hostname}
          </h3>
          <div className="domain-badges">
            <span className={`status domain-status-${domain.status}`}>{statusLabels[domain.status]}</span>
            {domain.primary && <Badge variant="secondary">Primary</Badge>}
            <span className="muted domain-kind">{domain.kind === "subdomain" ? "Subdomain" : "Your domain"}</span>
          </div>
        </div>
        {canManage && (
          <div className="domain-actions">
            {domain.kind === "custom" && (
              <Button variant="outline" size="sm" aria-disabled={busy} onClick={() => !busy && void checkNow()}>
                {call === "check" ? <Spinner /> : <RefreshCwIcon />}
                {call === "check" ? "Checking" : "Check now"}
                <span className="visually-hidden">{hostname}</span>
              </Button>
            )}
            {domain.status === "active" && !domain.primary && (
              <Button variant="outline" size="sm" aria-disabled={busy} onClick={() => !busy && void makePrimary()}>
                <StarIcon />
                Make primary
                <span className="visually-hidden">{hostname}</span>
              </Button>
            )}
            <Button variant="ghost" size="sm" aria-disabled={busy} onClick={() => !busy && void removeDomain()}>
              <Trash2Icon />
              Remove
              <span className="visually-hidden">{hostname}</span>
            </Button>
          </div>
        )}
      </div>
      {domain.error && <p className="domain-error">{domain.error}</p>}
      {domain.kind === "custom" && domain.status !== "active" && domain.records.length > 0 && (
        <DnsRecords domain={domain} />
      )}
      {domain.kind === "custom" && <CheckTimes domain={domain} />}
    </article>
  )
}

const foundLabels = { true: "Found", false: "Not found yet", null: "Not checked" } as const

const purposeLabels = {
  routing: "Points the domain at us. Required.",
  ownership: "Proves you own the domain. Required.",
  prevalidation: "Lets us verify the domain before it points at us. Optional.",
  certificate: "Lets us issue the domain’s certificate."
} as const

/** The records to add at the domain's DNS provider, each with a copy button and whether the last check found it. */
function DnsRecords({ domain }: { domain: Domain }) {
  return (
    <section className="dns-records" aria-label={`DNS records for ${domain.hostname}`}>
      <p className="dns-records-intro">Add these records where you manage {domain.hostname}:</p>
      <ul>
        {domain.records.map((record) => (
          <li key={`${record.type} ${record.name} ${record.value}`} className="dns-record">
            <div className="dns-record-head">
              <span className="dns-type">{record.type}</span>
              <span className={`dns-found dns-found-${String(record.found)}`}>
                {foundLabels[String(record.found) as "true"]}
              </span>
            </div>
            <p className="muted dns-purpose">{purposeLabels[record.purpose]}</p>
            <dl>
              <RecordValue label="Name" value={record.name} what={`${record.type} record name`} />
              <RecordValue label="Value" value={record.value} what={`${record.type} record value`} />
            </dl>
          </li>
        ))}
      </ul>
    </section>
  )
}

function RecordValue({ label, value, what }: { label: string; value: string; what: string }) {
  return (
    <div className="dns-value">
      <dt>{label}</dt>
      <dd>
        <code>{value}</code>
        <Button variant="ghost" size="icon-sm" aria-label={`Copy ${what}`} onClick={() => void copy(value, what)}>
          <CopyIcon />
        </Button>
      </dd>
    </div>
  )
}

/** When a custom domain was last checked, and when it's checked next. */
function CheckTimes({ domain }: { domain: Domain }) {
  const { lastCheckedAt, nextCheckAt } = domain
  if (!lastCheckedAt) {
    return null
  }
  return (
    <p className="muted domain-checked">
      Last checked <time dateTime={lastCheckedAt.toISOString()}>{formatTime(lastCheckedAt)}</time>.
      {nextCheckAt && (
        <>
          {" "}
          Next check around <time dateTime={nextCheckAt.toISOString()}>{formatTime(nextCheckAt)}</time>.
        </>
      )}
    </p>
  )
}
