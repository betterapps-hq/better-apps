import { createRouter, Link } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"

const PageNotFound = () => (
  <main className="page">
    <h1>Page not found</h1>
    <Link to="/">See all invoices</Link>
  </main>
)

export const getRouter = () => createRouter({ routeTree, defaultNotFoundComponent: PageNotFound })

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
