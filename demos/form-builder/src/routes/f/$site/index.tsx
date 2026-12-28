import { createFileRoute } from "@tanstack/react-router"
import { NoForm } from "../../../publicForm/NoForm"
import { getSite } from "../../../publicForm/publicForm.functions"

/** The root of an organization's own domain. Each of its forms has an address under it. */
export const Route = createFileRoute("/f/$site/")({
  loader: ({ params }) => getSite({ data: params }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.name ?? "Better Forms" }] }),
  component: SitePage
})

function SitePage() {
  return <NoForm brand={Route.useLoaderData()} />
}
