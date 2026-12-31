import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { getViewer } from "../session/viewer.functions"

/** The pages for the people who make forms. */
export const Route = createFileRoute("/_app")({
  // Runs beside the page's own loader, so opening something never waits for this first.
  loader: async ({ location }) => {
    const viewer = await getViewer()
    if (!viewer) {
      throw redirect({ to: "/sign-in", search: location.pathname === "/" ? {} : { redirect: location.href } })
    }
    const { organization } = viewer
    if (!organization) {
      throw redirect({ to: "/sign-up" })
    }
    return { ...viewer, organization }
  },
  component: Outlet
})
