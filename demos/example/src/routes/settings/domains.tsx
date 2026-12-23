import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { createFileRoute } from "@tanstack/react-router"
import { DomainSettings } from "../../domain-settings"
import { toSignIn } from "../../sign-in-redirect"
import { alerts } from "../../ui"

export const Route = createFileRoute("/settings/domains")({
  loader: async ({ parentMatchPromise, location }) => {
    const { loaderData: viewer } = await parentMatchPromise
    if (!viewer) {
      throw toSignIn(location)
    }
  },
  head: () => ({ meta: [{ title: "Domains – Better Invoices" }] }),
  component: Domains
})

function Domains() {
  return (
    <div className="narrow">
      <div className="page-head">
        <div>
          <h1>Domains</h1>
          <p>Choose where people reach your workspace, on a subdomain of ours or on a domain you own.</p>
        </div>
      </div>
      <AlertRegion manager={alerts} region="domains" label="Domain alerts" />
      {/* The domains load in the browser, so the server render never holds them. */}
      <DomainSettings />
    </div>
  )
}
