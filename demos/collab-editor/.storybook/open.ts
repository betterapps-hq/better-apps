import { toast } from "@buildkitgg/shadcn"
import { createMemoryHistory } from "@tanstack/react-router"
import { getRouter } from "../src/router"
import { Route as root } from "../src/routes/__root"
import { AppFrame } from "../src/shell/AppFrame"
import { alerts } from "../src/ui"
import { Browser } from "../test/browser"
import { startOpenDay, type OpenDay } from "../test/openDay"
import { callFrom } from "../test/serverFunctions"
import { siteUrl } from "../test/site"
import { closeEverything, openWindow, windowOf } from "../test/window"
import { counted } from "./settled"

// Storybook has the document already, so the root only brings what's around a page.
Object.assign(root.options, { shellComponent: AppFrame })

export type Name = "ada" | "grace" | "alan" | "katherine" | "dorothy" | "noor"

export interface Visit {
  /** Who's looking, or `null` for a visitor. */
  who: Name | null
  /** Puts what the story shows in the space, and does what they did before. */
  prepare?: ((day: OpenDay, browser: Browser) => unknown) | undefined
}

/** Starts the space afresh, and gives this window to whoever is looking. */
export async function startVisit({ who, prepare }: Visit): Promise<OpenDay> {
  await closeEverything()
  toast.close()
  alerts.dismissAll()
  window.sessionStorage.clear()
  const day = await startOpenDay()
  const browser = who ? day[who] : new Browser()
  await prepare?.(day, browser)
  openWindow(browser)
  callFrom({ run: async (work) => counted(async () => browser.run(work)) })
  return day
}

/** Loads what the app shows at an address, and at the one that sends the window on to, if it does. */
export async function openAt(address: string): Promise<OpenRouter> {
  const { wentTo } = windowOf()
  const before = wentTo.length
  const router = getRouter()
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [address] }),
    origin: siteUrl
  })
  await router.load()
  const next = wentTo.at(-1)
  return wentTo.length > before && next ? openAt(next) : router
}

export type OpenRouter = Awaited<ReturnType<typeof getRouter>>
