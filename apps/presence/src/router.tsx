import { createRouter } from "@tanstack/react-router"
import { Notice } from "./notice"
import { routeTree } from "./routeTree.gen"

export const getRouter = () =>
  createRouter({ routeTree, defaultNotFoundComponent: () => <Notice title="Page not found" /> })

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
