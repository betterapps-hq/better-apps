import { createFileRoute } from "@tanstack/react-router"
import { setResponseStatus } from "@tanstack/react-start/server"
import { LinkOff } from "../../publicForm/LinkOff"
import { getLinkOwner } from "../../publicForm/publicForm.functions"
import { handlers } from "../../server/app.server"

// Short links open here, at /s/{code}, and redirect to what they point to. One that doesn't open shows a page instead.
export const Route = createFileRoute("/s/$")({
  server: {
    handlers: {
      GET: async (context) => {
        const response = await handlers.ANY(context)
        if (response.status !== 404) {
          return response
        }
        setResponseStatus(404)
        return context.next()
      }
    }
  },
  loader: ({ params }) => getLinkOwner({ data: { code: params._splat ?? "" } }),
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData ? "This link is off" : "This link doesn’t open anything" },
      { name: "robots", content: "noindex" }
    ]
  }),
  component: LinkOffPage
})

function LinkOffPage() {
  return <LinkOff owner={Route.useLoaderData()} />
}
