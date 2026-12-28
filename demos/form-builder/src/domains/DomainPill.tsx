import type { Domain } from "@better-apps/domains/react"

const looks = {
  active: { label: "Working", className: "is-good" },
  pending: { label: "Not there yet", className: "is-yellow" },
  failed: { label: "Not working", className: "is-bad" }
} as const satisfies Record<Domain["status"], { label: string; className: string }>

/** Whether a domain works. */
export function DomainPill({ status }: Pick<Domain, "status">) {
  const { label, className } = looks[status]
  return <span className={`pill has-dot ${className}`}>{label}</span>
}
