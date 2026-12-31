import { attachmentsHttp } from "@better-apps/attachments/http"
import { domainsHttp } from "@better-apps/domains/http"
import { BetterAppsProvider } from "@better-apps/react"
import { schedulingHttp } from "@better-apps/scheduling/http"
import { shortLinksHttp } from "@better-apps/short-links/http"
import { createRouter } from "@tanstack/react-router"
import { createBetterAppsClient } from "better-apps/client"
import type { App } from "./appTypes"
import { ErrorMessage } from "./components/ErrorMessage"
import { NotFound } from "./components/NotFound"
import { ownDomainRewrite } from "./lib/addresses"
import { locationsHttp } from "./locations/locationsHttp"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  // A client per router. The server makes a router for each request, so what one person sees never reaches another.
  const client = createBetterAppsClient<App>({
    http: {
      attachments: attachmentsHttp,
      domains: domainsHttp,
      locations: locationsHttp,
      scheduling: schedulingHttp,
      shortLinks: shortLinksHttp
    }
  })
  return createRouter({
    routeTree,
    rewrite: ownDomainRewrite,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 10_000,
    defaultErrorComponent: ErrorMessage,
    defaultNotFoundComponent: NotFound,
    Wrap: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
}
