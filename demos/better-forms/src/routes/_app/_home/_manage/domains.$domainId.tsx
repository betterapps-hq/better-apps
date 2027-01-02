import { domainsRepository } from "@better-apps/domains/react"
import { createFileRoute, Navigate } from "@tanstack/react-router"
import { ConnectPage } from "../../../../domains/ConnectPage"

export const Route = createFileRoute("/_app/_home/_manage/domains/$domainId")({
  head: () => ({ meta: [{ title: "Connect a domain | Better Forms" }] }),
  component: Connect
})

function Connect() {
  const { domainId } = Route.useParams()
  const { domains, state } = domainsRepository.views.useDomains()
  const domain = domains.find(({ id }) => id === domainId)
  if (domain) {
    return <ConnectPage domain={domain} />
  }
  // One that's removed has nothing to connect.
  return state === "loading" ? null : <Navigate to="/domains" replace />
}
