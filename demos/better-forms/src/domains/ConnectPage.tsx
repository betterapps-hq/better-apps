import { domainsRepository, type Domain } from "@better-apps/domains/react"
import { Button } from "@buildkitgg/shadcn"
import { Link, useNavigate } from "@tanstack/react-router"
import { ChevronLeftIcon, RefreshCwIcon } from "lucide-react"
import { WebName } from "../components/WebName"
import { shownHost } from "../lib/addresses"
import { announce } from "../lib/announce"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { ExampleStage } from "../organization/ExampleStage"
import { useViewer } from "../session/useViewer"
import { recordCount } from "./domainWords"
import { RecordCard } from "./RecordCard"
import { useUntilReady } from "./useUntilReady"

/** What someone has to add where they bought their domain, before forms open on it. */
export function ConnectPage({ domain }: { domain: Domain }) {
  const { id, hostname, status, records, error } = domain
  const name = shownHost(hostname)
  const navigate = useNavigate()
  const { organization } = useViewer()
  const { calls } = domainsRepository.views.useDomains()
  const { mutateAsync: check } = domainsRepository.useCheckDomain(id)
  const { writeError, run } = useAction()
  useRefusal(writeError)
  const isPointed = records.some(({ purpose, found }) => purpose === "routing" && found)
  const isChecking = calls[id] === "check"

  useUntilReady(domain, () => {
    announce(`${name} works. Your forms use it now.`)
    void navigate({ to: "/domains" })
  })

  return (
    <div className="sides">
      <main id="main" className="side-work connect" tabIndex={-1}>
        <Link to="/domains" className="back-link">
          <ChevronLeftIcon className="icon" />
          Domains
        </Link>
        <div className="stack gap-1">
          <h1 className="page-title">
            Connect <WebName>{name}</WebName>
          </h1>
          <p className="page-about">
            Go to where you bought your domain, find its DNS settings, and add {recordCount(records.length)}. If it adds
            your domain to a name by itself, leave that part off.
          </p>
        </div>
        <div className="stack gap-3">
          {records.map((record) => (
            <RecordCard key={`${record.type} ${record.name}`} record={record} />
          ))}
        </div>
        {/* While the address points nowhere yet, its card says so. */}
        {error && (status === "failed" || isPointed) && <p className="connect-note">{error}</p>}
        <div className="connect-check">
          <Button aria-disabled={isChecking} onClick={() => void run(() => check({ domainId: id }))}>
            <RefreshCwIcon className={isChecking ? "is-turning" : ""} />
            {isChecking ? "Checking" : "Check again"}
          </Button>
          <output className="muted">It can take up to an hour. Close this page if you like. We keep checking.</output>
        </div>
      </main>
      <ExampleStage title="What people will see" site={`https://${hostname}`} isWaiting brand={organization} />
    </div>
  )
}
