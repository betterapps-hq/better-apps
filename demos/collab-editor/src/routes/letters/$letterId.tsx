import { BetterAppsProvider } from "@better-apps/react"
import { createFileRoute, notFound, redirect } from "@tanstack/react-router"
import { createBetterAppsClient } from "better-apps/client"
import { useMemo } from "react"
import { chooseVisitor, welcomeGuest } from "../../arrival.functions"
import type { App } from "../../better-apps.server"
import { people, visitorHeader, visitors, type Visitor } from "../../demo"
import { LetterPage } from "../../letter/letter-page"
import { letterOf } from "../../letters"
import { Notice } from "../../notice"

export interface LetterSearch {
  /** Who the page is for. A link somebody copied leaves it out. */
  as?: Visitor | undefined
}

export const Route = createFileRoute("/letters/$letterId")({
  validateSearch: (search): LetterSearch => ({ as: visitors.find(({ id }) => id === search.as)?.id }),
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { letterId }, deps: { as } }) => {
    const letter = letterOf(letterId)
    if (!letter) {
      throw notFound()
    }
    if (!as) {
      const chosen = await chooseVisitor({ data: { letterId } })
      throw redirect({ to: "/letters/$letterId", params: { letterId }, search: { as: chosen }, replace: true })
    }
    if (!people.some(({ id }) => id === as)) {
      await welcomeGuest()
    }
    return { letter, as }
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.letter.title ?? "Letter not found" }] }),
  notFoundComponent: () => <Notice title="Letter not found" />,
  component: LetterRoute
})

function LetterRoute() {
  const { letter, as } = Route.useLoaderData()
  // Each visitor has a client of their own, so another one joins as someone else.
  const client = useMemo(() => createBetterAppsClient<App>({ headers: { [visitorHeader]: as } }), [as])
  return (
    <BetterAppsProvider client={client}>
      <LetterPage key={`${as} ${letter.id}`} letter={letter} />
    </BetterAppsProvider>
  )
}
