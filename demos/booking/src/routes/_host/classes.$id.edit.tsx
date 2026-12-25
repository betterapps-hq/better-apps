import { Button, Card, CardContent } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { ClassFields } from "../../classes/ClassFields"
import { detailsOf, draftOf } from "../../classes/classForm"
import { PageHeader } from "../../components/PageHeader"
import { useAction } from "../../lib/useAction"
import { getClass, updateClass } from "../../scheduling/host.functions"

export const Route = createFileRoute("/_host/classes/$id/edit")({
  loader: ({ params: { id } }) => getClass({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `Edit ${loaderData?.title ?? "class"} | Better Booking` }] }),
  component: EditClassPage
})

function EditClassPage() {
  const series = Route.useLoaderData()
  const { id, title, places, canEdit } = series
  const navigate = Route.useNavigate()
  const { isBusy, run } = useAction()
  const [draft, setDraft] = useState(() => draftOf(series))

  async function save() {
    if (await run(() => updateClass({ data: { id, ...detailsOf(draft) } }), { done: "Changes saved" })) {
      await navigate({ to: "/classes/$id", params: { id } })
    }
  }

  return (
    <form
      className="stack gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <PageHeader title={`Edit ${title}`} about="To move or cancel a date, open it on the class’s page.">
        <Button variant="ghost" nativeButton={false} render={<Link to="/classes/$id" params={{ id }} />}>
          Cancel
        </Button>
        {canEdit && (
          <Button type="submit" aria-disabled={isBusy}>
            Save changes
          </Button>
        )}
      </PageHeader>
      <div className="columns class-form-columns">
        <Card>
          <CardContent className="stack gap-6">
            <ClassFields
              draft={draft}
              places={places}
              isNew={false}
              onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
            />
          </CardContent>
        </Card>
      </div>
    </form>
  )
}
