import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { SearchProvider } from "../shell/SearchProvider"
import { SpaceRoomProvider } from "../spaces/SpaceRoomProvider"
import { getSpace } from "../spaces/spaces.functions"
import { alerts } from "../ui"

/** Everything for the people in a space. */
export const Route = createFileRoute("/_space")({
  loader: async ({ location }) => {
    const answer = await getSpace()
    if (answer.state === "signed-out") {
      throw redirect({ to: "/sign-in", search: location.pathname === "/" ? {} : { redirect: location.href } })
    }
    if (answer.state === "nowhere") {
      throw redirect({ to: "/new-space" })
    }
    return answer.space
  },
  component: SpaceLayout
})

function SpaceLayout() {
  return (
    <SpaceRoomProvider>
      <SearchProvider>
        <div className="alerts">
          <AlertRegion manager={alerts} label="Notifications" />
        </div>
        <Outlet />
      </SearchProvider>
    </SpaceRoomProvider>
  )
}
