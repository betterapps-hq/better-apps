import { createHash } from "node:crypto"
import type { AFDDomain, CdnManagementClient } from "@azure/arm-cdn"
import type { HostnameProvider, ProviderHostname } from "@better-apps/domains"

type FrontDoor = Pick<CdnManagementClient, "afdCustomDomains" | "routes">
type FrontDoorOptions = { group: string; profile: string; endpoint: string; target: string; originGroupId: string }

async function optional<T>(operation: () => Promise<T>) {
  try {
    return await operation()
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) {
      return null
    }
    throw error
  }
}

function domainStatus(id: string, domain: AFDDomain, serving: boolean): ProviderHostname {
  const hostname = domain.hostName!
  const token = domain.validationProperties?.validationToken
  const status = domain.domainValidationState
  const blocked = status === "Rejected" || domain.provisioningState === "Failed" || domain.deploymentStatus === "Failed"
  const ready = serving && domain.deploymentStatus === "Succeeded"
  let state: ProviderHostname["status"] = "pending"
  let certificate: ProviderHostname["certificate"] = "pending"
  if (blocked) {
    state = "blocked"
    certificate = "failed"
  } else if (status === "TimedOut") {
    state = "moved"
  } else if (ready && (status === "Approved" || status === "PendingRevalidation")) {
    state = "active"
    certificate = status === "Approved" ? "active" : "stalled"
  }
  return {
    id,
    hostname,
    status: state,
    certificate,
    errors: blocked ? ["Front Door could not validate or deploy this hostname."] : [],
    records:
      token && status !== "Approved"
        ? [{ type: "TXT", name: "_dnsauth." + hostname, value: token, purpose: "certificate" }]
        : []
  }
}

/** One route per hostname keeps updates to different tenants independent. */
export function frontDoor(
  client: FrontDoor,
  { group, profile, endpoint, target, originGroupId }: FrontDoorOptions
): HostnameProvider {
  const domains = client.afdCustomDomains
  const routes = client.routes
  const read = (id: string) => optional(() => domains.get(group, profile, id))
  async function readRoute(id: string, domain: AFDDomain) {
    const route = await optional(() => routes.get(group, profile, endpoint, id))
    if (
      route &&
      (!domain.id ||
        route.customDomains?.length !== 1 ||
        route.customDomains[0].id !== domain.id ||
        route.originGroup?.id !== originGroupId)
    ) {
      throw new Error("The Front Door route belongs to another domain or origin.")
    }
    return route
  }
  async function attach(id: string, domain: AFDDomain) {
    let route = await readRoute(id, domain)
    if (!route && domain.domainValidationState === "Approved") {
      route = await routes
        .create(group, profile, endpoint, id, {
          originGroup: { id: originGroupId },
          customDomains: [{ id: domain.id }],
          supportedProtocols: ["Http", "Https"],
          patternsToMatch: ["/*"],
          forwardingProtocol: "HttpsOnly",
          httpsRedirect: "Enabled",
          linkToDefaultDomain: "Disabled",
          enabledState: "Enabled"
        })
        .pollUntilDone()
    }
    return domainStatus(id, domain, route?.deploymentStatus === "Succeeded")
  }
  return {
    routing: (hostname) => [{ type: "CNAME", name: hostname, value: target, purpose: "routing" }],
    async create(hostname) {
      const id = "tenant-" + createHash("sha256").update(hostname).digest("hex").slice(0, 24)
      const domain =
        (await read(id)) ??
        (await domains
          .create(group, profile, id, {
            hostName: hostname,
            tlsSettings: { certificateType: "ManagedCertificate", minimumTlsVersion: "TLS12" }
          })
          .pollUntilDone())
      if (domain.hostName !== hostname) {
        throw new Error("Front Door returned a different hostname.")
      }
      return attach(id, domain)
    },
    async get(id) {
      const domain = await read(id)
      return domain ? attach(id, domain) : null
    },
    async refresh(id) {
      await domains.refreshValidationToken(group, profile, id).pollUntilDone()
      return attach(id, await domains.get(group, profile, id))
    },
    async remove(id) {
      const domain = await read(id)
      if (!domain) {
        return
      }
      const route = await readRoute(id, domain)
      if (route) {
        await optional(() => routes.delete(group, profile, endpoint, id).pollUntilDone())
      }
      await optional(() => domains.delete(group, profile, id).pollUntilDone())
    }
  }
}
