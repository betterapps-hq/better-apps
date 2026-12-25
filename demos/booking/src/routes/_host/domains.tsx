import { Button, Skeleton } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { PageHeader } from "../../components/PageHeader"
import { AddDomainDialog } from "../../domains/AddDomainDialog"
import { DomainCard } from "../../domains/DomainCard"
import { useNow } from "../../domains/useNow"
import { useStudioDomains } from "../../domains/useStudioDomains"
import { domainAddress } from "../../lib/addresses"

export const Route = createFileRoute("/_host/domains")({
  head: () => ({ meta: [{ title: "Domains | Better Booking" }] }),
  component: DomainsPage
})

function DomainsPage() {
  const { domains, list, state, error, calls, reload, add, check, remove, setPrimary } = useStudioDomains()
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
      {state === "error" && (
        <div className="stack gap-3" role="alert">
          <p>{error?.message ?? "The domains didn’t load."}</p>
          <div>
            <Button variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        </div>
      )}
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
