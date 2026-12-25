import { SidebarInset, SidebarProvider } from "@buildkitgg/shadcn"
import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { getViewer } from "../session/viewer.functions"
import { HostHeader } from "../shell/HostHeader"
import { HostSidebar } from "../shell/HostSidebar"
import { alerts } from "../ui"

/** The pages for the people who run a studio or host for it. */
export const Route = createFileRoute("/_host")({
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
  component: HostLayout
})

function HostLayout() {
  return (
    <SidebarProvider style={{ "--sidebar-width": "15rem" }}>
      <HostSidebar />
      <SidebarInset id="main" tabIndex={-1}>
        <HostHeader />
        <div className="page">
          <AlertRegion manager={alerts} label="Notifications" />
          <Outlet />
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
