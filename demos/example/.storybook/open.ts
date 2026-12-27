import { toast } from "@buildkitgg/shadcn"
import { createMemoryHistory } from "@tanstack/react-router"
import { AppShell } from "../src/app-shell"
import { getRouter } from "../src/router"
import { Route as root } from "../src/routes/__root"
import { alerts, modals } from "../src/ui"
import { startAgain } from "../test/firstStart"
import { setVisitor, site, type Someone } from "../test/visitor"
import { onLeave } from "./leaving"

// Storybook has the document already, so the root only brings what's around a page.
Object.assign(root.options, { shellComponent: AppShell })

export interface Visit {
  /** Who's looking: someone in an organization, someone with a link, or `null` for anyone else. */
  who: Someone | (() => Promise<Someone>)
  /** Does what people did before, such as asking for an approval. */
  before?: (() => unknown) | undefined
}

/** Starts the app afresh, in the browser of whoever is looking. */
export async function startVisit({ who, before }: Visit): Promise<void> {
  await startAgain()
  toast.close()
  alerts.dismissAll()
  modals.clear()
  window.sessionStorage.clear()
  await before?.()
  setVisitor(typeof who === "function" ? await who() : who)
}

/** Loads what the app shows at an address, or where that leads, such as to the sign-in page. */
export async function openAt(address: string): Promise<ReturnType<typeof getRouter>> {
  const router = getRouter()
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [address] }),
    origin: site.origin
  })
  const { promise: left, resolve: leave } = Promise.withResolvers<string>()
  const stopListening = onLeave(leave)
  const next = await Promise.race([left, router.load()])
  stopListening()
  return next ? openAt(next) : router
}

export type OpenRouter = Awaited<ReturnType<typeof openAt>>
