import { RouterProvider } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { onLeave } from "./leaving"
import { openAt, startVisit, type OpenRouter, type Visit } from "./open"

export interface PageArgs extends Visit {
  /** The page's address. */
  at: string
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
    async ({ args: { at, ...visit } }: { args: PageArgs }) => {
      await startVisit(visit)
      return { opened: await openAt(at) }
    }
  ],
  render: (_args: PageArgs, { loaded }: { loaded: Record<string, unknown> }) => (
    <Window opened={(loaded as unknown as WindowProps).opened} />
  )
}
