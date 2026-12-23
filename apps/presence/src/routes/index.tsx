import { createFileRoute, Link } from "@tanstack/react-router"
import { invoices } from "../demo"

export const Route = createFileRoute("/")({ component: Invoices })

function Invoices() {
  return (
    <main className="page">
      <h1>Invoices</h1>
      <p>Open the same invoice in two tabs, as two people, to see them on each other&rsquo;s page.</p>
      <ul className="invoices">
        {invoices.map(({ id, customer }) => (
          <li key={id}>
            <Link to="/invoices/$invoiceId" params={{ invoiceId: id }} search={{ as: "ada" }}>
              {id}
            </Link>{" "}
            for {customer}
          </li>
        ))}
      </ul>
    </main>
  )
}
