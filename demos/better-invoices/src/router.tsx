import { createWorkflowsClient } from "@better-apps/approval-workflows/client"
import { workflowsHttp } from "@better-apps/approval-workflows/http"
import { attachmentsHttp } from "@better-apps/attachments/http"
import { collaborationHttp } from "@better-apps/collaboration/http"
import { createCommentsClient } from "@better-apps/comments/client"
import { commentsHttp } from "@better-apps/comments/http"
import { domainsHttp } from "@better-apps/domains/http"
import { BetterAppsProvider } from "@better-apps/react"
import { reactionsHttp } from "@better-apps/reactions/http"
import { shortLinksHttp } from "@better-apps/short-links/http"
import { createWebhooksClient } from "@better-apps/webhooks/client"
import { webhooksHttp } from "@better-apps/webhooks/http"
import { createRouter } from "@tanstack/react-router"
import { createBetterAppsClient } from "better-apps/client"
import type { App } from "./app-types"
import { ErrorMessage, NotFound } from "./components"
import { notesHttp } from "./notes-http"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  // A client per router, with its comments and approvals stores. The server makes a router for each request, so what one
  // viewer sees never reaches another viewer's page.
  const client = createBetterAppsClient<App>({
    http: {
      attachments: attachmentsHttp,
      collaboration: collaborationHttp,
      comments: commentsHttp,
      domains: domainsHttp,
      notes: notesHttp,
      reactions: reactionsHttp,
      shortLinks: shortLinksHttp,
      webhooks: webhooksHttp,
      workflows: workflowsHttp
    }
  })
  const comments = createCommentsClient(client)
  const workflows = createWorkflowsClient(client)
  const router = createRouter({
    routeTree,
    context: { comments, workflows },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultErrorComponent: ErrorMessage,
    defaultNotFoundComponent: NotFound,
    // What's loaded for the server render reaches the browser with the router's own state, so the first paint has it.
    dehydrate: () => ({ comments: comments.dehydrate(), workflows: workflows.dehydrate() }),
    hydrate: (dehydrated) => {
      comments.hydrate(dehydrated.comments)
      workflows.hydrate(dehydrated.workflows)
    },
    Wrap: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
  // Comments empty themselves when someone else turns out to be reading, such as after a session ended in another tab.
  // The rest of the page was loaded for the person who left, so it loads again too.
  comments.onReset(() => {
    workflows.reset()
    createWebhooksClient(client).reset()
    void router.invalidate()
  })
  return router
}
