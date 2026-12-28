import type { Domain } from "@better-apps/domains/react"
import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { GlobeIcon } from "lucide-react"
import { WebName } from "../components/WebName"
import { shownHost } from "../lib/addresses"
import { DomainPill } from "./DomainPill"

interface DomainRowProps {
  domain: Domain
  /** Whether the organization's forms are on it. */
  isUsed: boolean
  about: string
  onRemove: () => void
}

/** One of the organization's domains, and whether it works. */
export function DomainRow({ domain: { id, hostname, kind, status }, isUsed, about, onRemove }: DomainRowProps) {
  const name = shownHost(hostname)
  return (
    <li className={`domain ${isUsed ? "is-used" : ""}`}>
      <span className="tile">
        <GlobeIcon />
      </span>
      <span className="grow">
        <strong>
          <WebName>{name}</WebName>
        </strong>
        <span className="muted small">{about}</span>
      </span>
      <span className="domain-end">
        <DomainPill status={status} />
        {status !== "active" && (
          <Link
            to="/domains/$domainId"
            params={{ domainId: id }}
            className="text-link"
            aria-label={`Connect it: ${name}`}
          >
            Connect it
          </Link>
        )}
        {kind === "custom" && (
          <Button variant="ghost" className="button-quiet button-sm" aria-label={`Remove ${name}`} onClick={onRemove}>
            Remove
          </Button>
        )}
      </span>
    </li>
  )
}
