import { domainsRepository, type Domain } from "@better-apps/domains/react"
import { Button } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { shownHost } from "../lib/addresses"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { ExampleStage } from "../organization/ExampleStage"
import { useExample } from "../organization/useExample"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { AddDomainDialog } from "./AddDomainDialog"
import { DomainRow } from "./DomainRow"
import { aboutDomain } from "./domainWords"
import { ownFirst, usedDomain } from "./organizationDomains"

/** The organization's domains: its free address, and the ones it owns. */
export function DomainsPage() {
  const { organization } = useViewer()
  const { forms } = useExample()
  const { domains, state, reload } = domainsRepository.views.useDomains()
  const { mutateAsync: remove } = domainsRepository.useRemoveDomain()
  const { mutateAsync: setPrimary } = domainsRepository.useSetPrimaryDomain()
  const [isAdding, setAdding] = useState(false)
  const { writeError, run } = useAction()
  useRefusal(writeError)
  const used = usedDomain(domains)

  async function askToRemove({ id, hostname, status }: Domain) {
    const name = shownHost(hostname)
    const isInUse = id === used?.id
    const next = isInUse ? ownFirst(domains).find((domain) => domain.id !== id && domain.status === "active") : used
    const isMeant = await modals.confirm({
      title: `Remove ${name}?`,
      description:
        status === "active"
          ? `Links and posters with this address stop working. Your forms stay open${next ? ` at ${shownHost(next.hostname)}` : ""}, and short links keep working.`
          : "Nothing opens at it yet. You can add it again later.",
      confirmLabel: "Remove it",
      cancelLabel: "Cancel"
    })
    if (isMeant) {
      await run(async () => {
        if (isInUse && next) {
          await setPrimary({ domainId: next.id, primary: true })
        }
        await remove({ domainId: id })
      }, `${name} is removed`)
    }
  }

  return (
    <div className="sides">
      <main id="main" className="side-work" tabIndex={-1}>
        <div className="page-heading">
          <div className="stack gap-1">
            <h1 className="page-title">Domains</h1>
            <p className="page-about">The address people see when they open your forms.</p>
          </div>
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            Add a domain
          </Button>
        </div>
        {state === "error" && domains.length === 0 ? (
          <p className="card links-missing">
            <span className="grow">Your domains didn’t load.</span>
            <Button variant="outline" className="button-line" onClick={() => void reload().catch(() => undefined)}>
              Try again
            </Button>
          </p>
        ) : (
          domains.length > 0 && (
            <ul className="card domains">
              {ownFirst(domains).map((domain) => (
                <DomainRow
                  key={domain.id}
                  domain={domain}
                  isUsed={domain.id === used?.id}
                  about={aboutDomain(domain, { isUsed: domain.id === used?.id, forms })}
                  onRemove={() => void askToRemove(domain)}
                />
              ))}
            </ul>
          )
        )}
      </main>
      {used ? (
        <ExampleStage title="What people see" site={`https://${used.hostname}`} brand={organization} />
      ) : (
        <div className="side-stage is-only-wide" />
      )}
      {isAdding && <AddDomainDialog onClose={() => setAdding(false)} />}
    </div>
  )
}
