import { createMemoryHistory, RouterProvider } from "@tanstack/react-router"
import { getRouter } from "../src/router"
import { Route as root } from "../src/routes/__root"
import { AppShell } from "../src/shell/AppShell"
import { openStudio, type UserId } from "../test/studio"
import { startVisit, type Visit } from "../test/visit"
import { settled } from "./settled"
import { tablesFit } from "./tablesFit"

// Storybook has the document already, so the root only brings what's around a page.
Object.assign(root.options, { shellComponent: AppShell })

type Studio = Awaited<ReturnType<typeof openStudio>>

export interface PageArgs extends Pick<Partial<Visit>, "isDemo" | "answerFirst"> {
  /** Who's signed in, or `null` for a visitor. */
  who: UserId | null
  /** Puts what the story shows into its studio, and says at which address the page is. */
  open: (studio: Studio) => string | Promise<string>
}

/** Opens a page of the app at its address, in a studio of its own. */
async function openPage({ open, ...visit }: PageArgs) {
  const studio = await openStudio()
  const address = await open(studio)
  startVisit({ studio, ...visit })
  const router = getRouter()
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [address] }),
    origin: studio.url.origin
  })
  await router.load()
  return { router }
}

/** What the stories of a whole page share. */
export const page = {
  parameters: { layout: "fullscreen", controls: { disable: true } },
  loaders: [({ args }: { args: PageArgs }) => openPage(args)],
  // The accessibility check comes after this, so it sees the page and not a placeholder.
  afterEach: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await settled()
    await tablesFit(canvasElement)
  },
  render: (_args: PageArgs, { loaded }: { loaded: Record<string, unknown> }) => (
    <RouterProvider router={(loaded as Awaited<ReturnType<typeof openPage>>).router} />
  )
}
