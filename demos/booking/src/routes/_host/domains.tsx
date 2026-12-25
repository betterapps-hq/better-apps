import { useDomains } from "@better-apps/domains/react"
import { Button, Skeleton } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { AddDomainDialog } from "../../domains/AddDomainDialog"
import { DomainCard } from "../../domains/DomainCard"
import { domainAddress } from "../../lib/addresses"
import { useNow } from "../../lib/useNow"

export const Route = createFileRoute("/_host/domains")({
  head: () => ({ meta: [{ title: "Domains | Better Booking" }] }),
  component: DomainsPage
})

function DomainsPage() {
  const { domains, list, state, error, calls, reload, add, check, remove, setPrimary } = useDomains()
  const [isAdding, setAdding] = useState(false)
  const now = useNow()

  return (
    <>
      <PageHeader title="Domains" about="The address people see on your booking pages and short links">
        {list?.canManage && (
          <Button onClick={() => setAdding(true)} disabled={domains.length >= list.maxPerOrg}>
            <PlusIcon />
            Add domain
          </Button>
        )}
      </PageHeader>
      {state === "error" && <LoadError error={error} onRetry={reload} />}
      {state === "loading" && (
        <div className="stack gap-4">
          <output className="visually-hidden">Loading domains</output>
          <Skeleton className="domain-loading" />
          <Skeleton className="domain-loading" />
        </div>
      )}
      {list && (
        <>
          {domains.length ? (
            <ul className="stack gap-4">
              {domains.map((domain) => (
                <li key={domain.id}>
                  <DomainCard
                    domain={domain}
                    address={domainAddress(domain)}
                    domains={{ check, remove, setPrimary }}
                    call={calls[domain.id]}
                    canManage={list.canManage}
                    now={now}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No domains yet. Your booking pages use Better Booking’s own address until you add one.
            </p>
          )}
          <p className="muted">
            {domains.length} of {list.maxPerOrg} domains
          </p>
        </>
      )}
      {isAdding && list && <AddDomainDialog list={list} add={add} onClose={() => setAdding(false)} />}
    </>
  )
}
