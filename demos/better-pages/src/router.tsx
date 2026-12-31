import { attachmentsHttp } from "@better-apps/attachments/http"
import { commentsHttp } from "@better-apps/comments/http"
import { mentionsHttp } from "@better-apps/mentions/http"
import { presenceHttp } from "@better-apps/presence/http"
import { BetterAppsProvider } from "@better-apps/react"
import { reactionsHttp } from "@better-apps/reactions/http"
import { shortLinksHttp } from "@better-apps/short-links/http"
import { createRouter } from "@tanstack/react-router"
import { createBetterAppsClient } from "better-apps/client"
import type { App } from "./appTypes"
import { ErrorMessage } from "./components/ErrorMessage"
import { NotFound } from "./components/NotFound"
import { routeTree } from "./routeTree.gen"
import { textsHttp } from "./text/textsHttp"

export function getRouter() {
  // A client per router. The server makes a router for each request, so what one person sees never reaches another.
  const client = createBetterAppsClient<App>({
    http: {
      attachments: attachmentsHttp,
      comments: commentsHttp,
      mentions: mentionsHttp,
      presence: presenceHttp,
      reactions: reactionsHttp,
      shortLinks: shortLinksHttp,
      texts: textsHttp
    }
  })
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 10_000,
    defaultErrorComponent: ErrorMessage,
    defaultNotFoundComponent: NotFound,
    Wrap: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
