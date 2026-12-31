import { createFileRoute, redirect } from "@tanstack/react-router"
import { z } from "zod"
import { AnswerPage } from "../../../../publicForm/AnswerPage"
import { formHead } from "../../../../publicForm/formHead"
import { loadForm } from "../../../../publicForm/loadForm"
import { NoFormHere } from "../../../../publicForm/NoFormHere"

/** A form for anyone to answer. On an organization's own domain it's at `/{form}`. */
export const Route = createFileRoute("/f/$site/$slug/")({
  // The short link someone came by.
  validateSearch: z.object({ via: z.string().max(100).optional().catch(undefined) }),
  loader: async ({ params }) => {
    const form = await loadForm(params)
    if (form.slug !== params.slug) {
      // The form moved, and its old address keeps working.
      throw redirect({ to: "/f/$site/$slug", params: { ...params, slug: form.slug }, search: true })
    }
    return form
  },
  head: ({ loaderData }) => formHead(loaderData),
  component: PublicFormPage,
  notFoundComponent: NoFormHere
})

function PublicFormPage() {
  const form = Route.useLoaderData()
  const { via } = Route.useSearch()
  return <AnswerPage key={form.id} form={form} via={via ?? null} />
}
