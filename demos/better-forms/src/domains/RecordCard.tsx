import type { Domain } from "@better-apps/domains/react"
import { RecordPart } from "./RecordPart"

type DnsRecord = Domain["records"][number]

/** A DNS record to add where the domain was bought, and whether it was there at the last check. */
export function RecordCard({ record: { type, name, value, found } }: { record: DnsRecord }) {
  return (
    <section className="card record" aria-label={`${type} record`}>
      <header>
        <h2>{type}</h2>
        <span className={`pill has-dot ${found ? "is-good" : "is-yellow"}`}>{found ? "Found" : "Not there yet"}</span>
      </header>
      <div className="record-parts">
        <RecordPart label="Name" type={type} text={name} />
        <RecordPart label="Value" type={type} text={value} />
      </div>
    </section>
  )
}
