import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import type { Decorator } from "@storybook/react-vite"
import { RouterContextProvider } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { AppFrame } from "../src/shell/AppFrame"
import { SpaceRoomProvider } from "../src/spaces/SpaceRoomProvider"
import { alerts } from "../src/ui"
import { openAt, startVisit, type OpenRouter, type Visit } from "./open"

interface InSpaceProps {
  router: OpenRouter
  children: ReactNode
}

/** What a part of a page finds around it in the app: links, the space and who's in it, tooltips and short messages. */
function InSpace({ router, children }: InSpaceProps) {
  return (
    <RouterContextProvider router={router}>
      <SpaceRoomProvider>
        <AppFrame>
          <div className="alerts">
            <AlertRegion manager={alerts} label="Alerts" />
          </div>
          {children}
        </AppFrame>
      </SpaceRoomProvider>
    </RouterContextProvider>
  )
}

const inSpaceOf: Decorator = (Story, { loaded }) => (
  <InSpace router={(loaded as { router: OpenRouter }).router}>
    <Story />
  </InSpace>
)

/** Who looks at a story of a part of a page, and what's in the space. */
export const inSpace = (space: Visit) => ({ space })

/** What the stories of a part of a page share. Each says who's looking with `inSpace`. */
export const section = {
  loaders: [
    async ({ parameters }: { parameters: Record<string, unknown> }) => {
      await startVisit((parameters as ReturnType<typeof inSpace>).space)
      return { router: await openAt("/") }
    }
  ],
  decorators: [inSpaceOf]
}
