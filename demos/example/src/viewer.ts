import { getRouteApi } from "@tanstack/react-router"

const root = getRouteApi("__root__")
const invoicePage = getRouteApi("/invoices/$invoiceId")

/** Who the page is for, from the root route's loader, or `null` when nobody is signed in. */
export function useViewer() {
  return root.useLoaderData()
}

/**
 * Who an invoice's page is for, when they're in its organization. `null` for anyone else, who only sees what a link lets
 * them, whether they're signed in or not.
 */
export function useTeamMember() {
  const viewer = useViewer()
  const { isTeam } = invoicePage.useLoaderData()
  return isTeam ? viewer : null
}
