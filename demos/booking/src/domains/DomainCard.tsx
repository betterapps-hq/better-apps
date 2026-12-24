import type { Domain, DomainCall } from "@better-apps/domains/react"
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Spinner
} from "@buildkitgg/shadcn"
import { CheckIcon, CopyIcon, EllipsisIcon, ExternalLinkIcon, RefreshCwIcon, StarIcon, TrashIcon } from "lucide-react"
import { StatusBadge } from "../components/StatusBadge"
import { attempt } from "../lib/attempt"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { modals } from "../ui"
import { DomainRecords } from "./DomainRecords"
import { aboutDomain, describeChecks } from "./domainWords"
import type { StudioDomains } from "./useStudioDomains"

interface DomainCardProps {
  domain: Domain
  /** Where it opens. */
  address: string
  domains: Pick<StudioDomains, "check" | "remove" | "setPrimary">
  /** What it's waiting for. */
  call: DomainCall | undefined
  canManage: boolean
  now: Date
}

const badges = {
  active: (
    <StatusBadge tone="brand">
      <CheckIcon />
      Ready
    </StatusBadge>
  ),
  pending: <StatusBadge tone="warning">Pending</StatusBadge>,
  failed: <StatusBadge tone="destructive">Failed</StatusBadge>
}

/** One of the organization's addresses, with the records it needs until it's ready. */
export function DomainCard({ domain, address, domains, call, canManage, now }: DomainCardProps) {
  const { run } = useAction()
  const { id, hostname, kind, status, primary, records } = domain
  const isReady = status === "active"

  const checkNow = () => run(() => attempt(domains.check(id)), { done: `Checked ${hostname}` })

  const makePrimary = () => run(() => attempt(domains.setPrimary(id)), { done: `New links use ${hostname}` })

  async function remove() {
    const confirmed = await modals.confirm({
      title: `Remove ${hostname}?`,
      description: "Booking pages and short links on it stop working. You can add it again later.",
      confirmLabel: "Remove domain",
      cancelLabel: "Keep it"
    })
    if (confirmed) {
      await run(() => attempt(domains.remove(id)), { done: `${hostname} is removed` })
    }
  }

  return (
    <Card className="domain">
      <div className="domain-header">
        <div className="stack">
          <div className="row row-wrap domain-name">
            <h2>{hostname}</h2>
            {badges[status]}
            {primary && <Badge variant="secondary">Primary</Badge>}
          </div>
          <p className="muted">{aboutDomain(domain)}</p>
        </div>
        <div className="row">
          {isReady && (primary || !canManage) && (
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<a href={address} target="_blank" rel="noreferrer" aria-label={`Open ${hostname}`} />}
            >
              <ExternalLinkIcon />
              Open
            </Button>
          )}
          {isReady && !primary && canManage && (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Make primary: ${hostname}`}
              aria-disabled={call !== undefined}
              onClick={() => void makePrimary()}
            >
              Make primary
            </Button>
          )}
          {!isReady && canManage && (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Check now: ${hostname}`}
              aria-disabled={call !== undefined}
              onClick={() => void checkNow()}
            >
              {call === "check" ? <Spinner /> : <RefreshCwIcon />}
              {call === "check" ? "Checking" : "Check now"}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${hostname}`} />}>
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void copyText(address, "Address")}>
                <CopyIcon />
                Copy address
              </DropdownMenuItem>
              {isReady && !primary && (
                <DropdownMenuItem render={<a href={address} target="_blank" rel="noreferrer" aria-label="Open" />}>
                  <ExternalLinkIcon />
                  Open
                </DropdownMenuItem>
              )}
              {canManage && isReady && kind === "custom" && (
                <DropdownMenuItem onClick={() => void checkNow()}>
                  <RefreshCwIcon />
                  Check now
                </DropdownMenuItem>
              )}
              {canManage && isReady && !primary && (
                <DropdownMenuItem onClick={() => void makePrimary()}>
                  <StarIcon />
                  Make primary
                </DropdownMenuItem>
              )}
              {canManage && (
                <DropdownMenuItem variant="destructive" onClick={() => void remove()}>
                  <TrashIcon />
                  Remove
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {!isReady && records.length > 0 && (
        <>
          <DomainRecords domain={domain} />
          <p className="muted">{describeChecks(domain, now)}</p>
        </>
      )}
    </Card>
  )
}
