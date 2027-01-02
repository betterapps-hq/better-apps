import type { Domain } from "@better-apps/domains/react"
import { domainsRepository } from "@better-apps/domains/react"
import { Button, FieldGroup, RadioGroup, RadioGroupItem } from "@buildkitgg/shadcn"
import { useStore } from "@tanstack/react-form"
import { Link, useRouter } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useId } from "react"
import { AddressField } from "../components/AddressField"
import { useAppForm } from "../fields/useAppForm"
import { moveForm } from "../forms/forms.functions"
import { whyNotSlug } from "../forms/slug"
import { shownHost } from "../lib/addresses"
import { useAction } from "../lib/useAction"
import { useViewer } from "../session/useViewer"

interface AddressFormProps {
  formId: string
  slug: string
  /** The organization's domains that work, the one its forms use first. */
  domains: readonly Domain[]
  onClose: () => void
}

/** Changes a form's address: its end, and for whoever runs the organization, the domain its forms are on. */
export function AddressForm({ formId, slug, domains, onClose }: AddressFormProps) {
  const router = useRouter()
  const { isManager } = useViewer()
  const { mutateAsync: setPrimary } = domainsRepository.useSetPrimaryDomain()
  const { writeError, run } = useAction()
  const now = domains.find(({ primary }) => primary)?.id ?? domains[0]?.id ?? ""

  const form = useAppForm({
    defaultValues: { domainId: now, slug },
    onSubmit: async ({ value }) => {
      const next = value.slug.trim().toLowerCase()
      const isDone = await run(async () => {
        if (next !== slug) {
          await moveForm({ data: { formId, slug: next } })
        }
        if (value.domainId !== now) {
          await setPrimary({ domainId: value.domainId, primary: true })
        }
      }, "The address is changed")
      if (isDone) {
        onClose()
        await router.invalidate({ sync: true })
      }
    }
  })
  const domainId = useStore(form.store, ({ values }) => values.domainId)

  return (
    <form.AppForm>
      <form.Form>
        <FieldGroup>
          {isManager && domains.length > 1 && (
            <RadioGroup
              className="domain-choice"
              aria-label="Domain"
              value={domainId}
              onValueChange={(picked) => form.setFieldValue("domainId", String(picked))}
            >
              {domains.map((domain) => (
                <DomainChoice key={domain.id} domain={domain} />
              ))}
            </RadioGroup>
          )}
          <form.Field name="slug" validators={{ onSubmit: ({ value }) => whyNotSlug(value.trim().toLowerCase()) }}>
            {(field) => (
              <AddressField
                label="After the slash"
                before="/"
                maxLength={60}
                value={field.state.value}
                error={field.state.meta.errors[0]}
                hint={
                  domainId === now
                    ? "The old address, short links and posters keep working."
                    : "All your forms move to this domain. Old addresses, short links and posters keep working."
                }
                onBlur={field.handleBlur}
                onChange={field.handleChange}
              />
            )}
          </form.Field>
          <form.Refusal error={writeError} />
          <div className="address-actions">
            {isManager && (
              <Link to="/domains" className="add-domain">
                <PlusIcon className="icon" />
                Add a domain
              </Link>
            )}
            <Button variant="ghost" className="button-quiet" onClick={onClose}>
              Cancel
            </Button>
            <form.Submit busy="Saving">Save</form.Submit>
          </div>
        </FieldGroup>
      </form.Form>
    </form.AppForm>
  )
}

function DomainChoice({ domain: { id, hostname, kind } }: { domain: Domain }) {
  const labelId = useId()
  return (
    <label htmlFor={`${labelId}-choice`} className="domain-choice-row">
      <RadioGroupItem
        id={`${labelId}-choice`}
        value={id}
        aria-labelledby={labelId}
        aria-describedby={`${labelId}-about`}
      />
      <span>
        <strong id={labelId}>{shownHost(hostname)}</strong>
        <span id={`${labelId}-about`} className="muted small">
          {kind === "custom" ? "Your own domain" : "Free with Better Forms"}
        </span>
      </span>
    </label>
  )
}
