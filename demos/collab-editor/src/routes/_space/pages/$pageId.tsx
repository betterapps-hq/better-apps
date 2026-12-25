import { createFileRoute, notFound, redirect } from "@tanstack/react-router"
import { PageView } from "../../../page/PageView"
import { titleOf } from "../../../pages/page"
import { enterPage } from "../../../pages/pages.functions"

export const Route = createFileRoute("/_space/pages/$pageId")({
  validateSearch: (search: Record<string, unknown>): { thread?: string | undefined } => ({
    thread: typeof search.thread === "string" ? search.thread : undefined
  }),
  loader: async ({ params: { pageId }, location, parentMatchPromise, preload }) => {
    const { loaderData: space } = await parentMatchPromise
    const page = space?.pages.find(({ id }) => id === pageId)
    if (page || preload || !space) {
      return { title: page ? titleOf(page) : null }
    }
    // It may be in another of the viewer's spaces, which then has to load as a whole.
    if (await enterPage({ data: { pageId } })) {
      throw redirect({ href: location.href, reloadDocument: true })
    }
    throw notFound()
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ? `${loaderData.title} | Better Pages` : "Better Pages" }]
  }),
  component: OpenPage
})

function OpenPage() {
  const { pageId } = Route.useParams()
  const { thread } = Route.useSearch()
  // Each page has its own text and its own room.
  return <PageView key={`${pageId} ${thread ?? ""}`} pageId={pageId} threadId={thread} />
}
