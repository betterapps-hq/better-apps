import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { Link, useNavigate } from "@tanstack/react-router"
import { PageHeader } from "../components/PageHeader"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import type { Series, useSeries } from "../lib/scheduling"
import { warnOverlaps } from "../lib/warnOverlaps"
import { useViewer } from "../session/useViewer"
import { AboutCard } from "./AboutCard"
import { settingsOf, valuesOf } from "./classForm"
import { SignUpFields } from "./SignUpFields"

interface EditClassFormProps {
  series: Series
  canManage: boolean
  update: ReturnType<typeof useSeries>["update"]
  writeError: Error | null
}

/** Changes a class on every date that's ahead. */
export function EditClassForm({ series, canManage, update, writeError }: EditClassFormProps) {
  const { id, title, timeZone } = series
  const viewer = useViewer()
  const navigate = useNavigate()
  const form = useAppForm({
    defaultValues: valuesOf(series, viewer.id),
    onSubmit: async ({ value }) => {
      const changed = await update(settingsOf(value))
      if (changed) {
        announce("Changes saved")
        warnOverlaps(changed.overlaps, timeZone)
        await navigate({ to: "/classes/$id", params: { id } })
      }
    }
  })
  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader title={`Edit ${title}`} about="To move or cancel a date, open it on the class’s page.">
          <Button variant="ghost" nativeButton={false} render={<Link to="/classes/$id" params={{ id }} />}>
            Cancel
          </Button>
          {canManage && <form.Submit>Save changes</form.Submit>}
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns class-form-columns">
          <AboutCard form={form} />
          <Card>
            <CardHeader>
              <h2>Sign-up</h2>
            </CardHeader>
            <CardContent className="stack gap-6">
              <SignUpFields form={form} />
            </CardContent>
          </Card>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
