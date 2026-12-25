import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { createFileRoute, Outlet, retainSearchParams } from "@tanstack/react-router"
import { z } from "zod"
import { getOrganization } from "../../scheduling/guest.functions"
import { SiteHeader } from "../../site/SiteHeader"
import { alerts } from "../../ui"

export const Route = createFileRoute("/book/$org")({
  validateSearch: z.object({
    /** The short link someone came from, which counts what they book. */
    via: z.string().max(64).optional().catch(undefined)
  }),
  search: { middlewares: [retainSearchParams(["via"])] },
  loader: ({ params: { org } }) => getOrganization({ data: { org } }),
  // The studio stays the same while someone picks a time, so picking never waits for it.
  staleTime: Infinity,
  component: SiteLayout
})

function SiteLayout() {
  const { name } = Route.useLoaderData()
  const { org } = Route.useParams()
  return (
    <div className="site">
      <SiteHeader name={name} org={org} />
      <main id="main" className="site-main" tabIndex={-1}>
        <AlertRegion manager={alerts} label="Notifications" />
        <Outlet />
      </main>
    </div>
  )
}
