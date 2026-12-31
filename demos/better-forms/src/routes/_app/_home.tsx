import { createFileRoute, Outlet } from "@tanstack/react-router"
import { HomeTabs } from "../../shell/HomeTabs"
import { OrganizationMenu } from "../../shell/OrganizationMenu"
import { TopBar } from "../../shell/TopBar"

/** Everything an organization has, with its tabs. */
export const Route = createFileRoute("/_app/_home")({
  component: HomeLayout
})

function HomeLayout() {
  return (
    <div className="app">
      <TopBar start={<OrganizationMenu />} tabs={<HomeTabs />} />
      <Outlet />
    </div>
  )
}
