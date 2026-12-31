import { RouterProvider } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { Browser } from "../test/browser"
import type { OpenDay } from "../test/openDay"
import { onLeave } from "./leaving"
import { openAt, startVisit, type OpenRouter, type Visit } from "./open"

export interface PageArgs extends Pick<Visit, "who"> {
  /** Puts what the story shows in the space, and says at which address the page is in their browser. */
  open: (day: OpenDay, browser: Browser) => string | Promise<string>
}

interface WindowProps {
  opened: OpenRouter
}

/** A browser's window. It opens the next page when one leaves with a full load, such as after signing in. */
function Window({ opened }: WindowProps) {
  const [{ router, visits }, setPage] = useState({ router: opened, visits: 0 })
  useEffect(
    () =>
      onLeave((address) => {
        void openAt(address).then((next) => setPage((before) => ({ router: next, visits: before.visits + 1 })))
      }),
    []
  )
  return <RouterProvider key={visits} router={router} />
}

/** What the stories of a whole page share. */
export const page = {
  parameters: { layout: "fullscreen", controls: { disable: true } },
  loaders: [
    async ({ args: { who, open } }: { args: PageArgs }) => {
      let address = "/"
      await startVisit({ who, prepare: async (...given) => void (address = await open(...given)) })
      return { opened: await openAt(address) }
    }
  ],
  render: (_args: PageArgs, { loaded }: { loaded: Record<string, unknown> }) => (
    <Window opened={(loaded as unknown as WindowProps).opened} />
  )
}
