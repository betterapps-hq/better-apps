// The addresses of domains' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Where each call is, such as `GET /:domainId`. An app passes it to its client. */
export const domainsHttp = {
  list: { method: "GET", path: "/" },
  add: { method: "POST", path: "/", created: "/:domain.id" },
  get: { method: "GET", path: "/:domainId" },
  setPrimary: { method: "PATCH", path: "/:domainId" },
  remove: { method: "DELETE", path: "/:domainId" },
  check: { method: "POST", path: "/:domainId/checks" }
} as const satisfies FeatureHttp
