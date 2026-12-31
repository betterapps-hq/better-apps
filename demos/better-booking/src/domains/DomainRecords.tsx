import type { Domain } from "@better-apps/domains/react"
import { Button } from "@buildkitgg/shadcn"
import { CheckIcon, CopyIcon } from "lucide-react"
import { DataTable, type Column } from "../components/DataTable"
import { StatusBadge } from "../components/StatusBadge"
import { copyText } from "../lib/copyText"

const columns: Column[] = [
  { title: "Type", width: 90 },
  { title: "Name", width: 346 },
  { title: "Value", width: 336 },
  { title: "Status", width: 170, align: "end" }
]

/** The DNS records a domain needs, the one that proves whose it is first, and whether each was there at the last check. */
export function DomainRecords({ domain }: { domain: Domain }) {
  return (
    <DataTable
      label={`DNS records for ${domain.hostname}`}
      columns={columns}
      rowHeight={48}
      rows={domain.records
        .toSorted((one, other) => Number(other.purpose === "ownership") - Number(one.purpose === "ownership"))
        .map(({ type, name, value, found }) => ({
          id: `${type} ${name} ${value}`,
          cells: [
            <span key="type" className="mono">
              {type}
            </span>,
            <CopyValue key="name" value={name} what={`${type} name`} />,
            <CopyValue key="value" value={value} what={`${type} value`} />,
            found ? (
              <StatusBadge key="status" tone="brand">
                <CheckIcon />
                Found
              </StatusBadge>
            ) : (
              <StatusBadge key="status" tone="warning">
                Not found
              </StatusBadge>
            )
          ]
        }))}
    />
  )
}

function CopyValue({ value, what }: { value: string; what: string }) {
  return (
    <span className="copy-value">
      <span className="mono">{value}</span>
      <Button variant="ghost" size="icon-sm" aria-label={`Copy the ${what}`} onClick={() => void copyText(value, what)}>
        <CopyIcon />
      </Button>
    </span>
  )
}
