import { createFileRoute, Outlet } from "@tanstack/react-router"
import { FormBar } from "../../../editor/FormBar"
import { FormDraftProvider } from "../../../editor/FormDraftProvider"
import { getForm } from "../../../forms/forms.functions"

/** A form for the people who made it, with its tabs. */
export const Route = createFileRoute("/_app/forms/$formId")({
  loader: ({ params }) => getForm({ data: { formId: params.formId } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.draft.name || "Untitled form"} | Better Forms` }]
  }),
  component: FormLayout
})

function FormLayout() {
  const form = Route.useLoaderData()
  return (
    <FormDraftProvider key={form.id} form={form}>
      <div className="app">
        <FormBar />
        <Outlet />
      </div>
    </FormDraftProvider>
  )
}
