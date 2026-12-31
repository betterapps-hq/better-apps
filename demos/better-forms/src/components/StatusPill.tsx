import type { FormStatus } from "../server/forms.server"

const looks = {
  open: { label: "Open", className: "is-good" },
  closed: { label: "Closed", className: "" },
  draft: { label: "Draft", className: "is-yellow" }
} as const satisfies Record<FormStatus, { label: string; className: string }>

/** Whether a form takes answers. */
export function StatusPill({ status }: { status: FormStatus }) {
  const { label, className } = looks[status]
  return <span className={`pill has-dot ${className}`}>{label}</span>
}
