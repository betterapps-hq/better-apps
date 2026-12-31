import { SidebarInset, SidebarProvider } from "@buildkitgg/shadcn"
import { createFileRoute, Outlet } from "@tanstack/react-router"
import { AppSidebar } from "../../shell/AppSidebar"
import { PhoneTabs } from "../../shell/PhoneTabs"

/** The screens with the sidebar beside them. A page that's open has the whole window. */
export const Route = createFileRoute("/_space/_shell")({ component: ShellLayout })

function ShellLayout() {
  return (
    <SidebarProvider style={{ "--sidebar-width": "17rem" }}>
      <AppSidebar />
      <SidebarInset id="main" tabIndex={-1}>
        <Outlet />
      </SidebarInset>
      <PhoneTabs />
    </SidebarProvider>
  )
}
