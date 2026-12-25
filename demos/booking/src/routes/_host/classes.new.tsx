import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { AboutCard } from "../../classes/AboutCard"
import { datesOf, settingsOf, valuesOf } from "../../classes/classForm"
import { DatesCard } from "../../classes/DatesCard"
import { SignUpFields } from "../../classes/SignUpFields"
import { PageHeader } from "../../components/PageHeader"
import { useAppForm } from "../../forms/useAppForm"
import { announce } from "../../lib/announce"
import { useEvents } from "../../lib/scheduling"
import { warnOverlaps } from "../../lib/warnOverlaps"
import { useViewer } from "../../session/useViewer"
import { useHostTimeZone } from "../../timeZones/useHostTimeZone"

export const Route = createFileRoute("/_host/classes/new")({
  head: () => ({ meta: [{ title: "New class | Better Booking" }] }),
  component: NewClassPage
})

function NewClassPage() {
  const viewer = useViewer()
  const timeZone = useHostTimeZone()
  const navigate = Route.useNavigate()
  const { create, writeError } = useEvents(null)
  const form = useAppForm({
    defaultValues: valuesOf(null, viewer.id),
    onSubmit: async ({ value }) => {
      const made = await create({
        ...settingsOf(value),
        ...datesOf(value),
        timeZone,
        bookedAsWhole: value.signUpFor === "class",
        isPublic: true
      })
      if (made?.seriesId) {
        announce(`${value.title} is on your booking page`)
        warnOverlaps(made.overlaps, timeZone)
        await navigate({ to: "/classes/$id", params: { id: made.seriesId } })
      }
    }
  })

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader title="New class" about="People sign up for dates you set">
          <Button variant="ghost" nativeButton={false} render={<Link to="/event-types" />}>
            Cancel
          </Button>
          <form.Submit>Create class</form.Submit>
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns class-form-columns">
          <div className="stack gap-6">
            <AboutCard form={form} />
            <DatesCard form={form} timeZone={timeZone} />
          </div>
          <Card>
            <CardHeader>
              <h2>Sign-up</h2>
            </CardHeader>
            <CardContent className="stack gap-6">
              <form.AppField name="signUpFor">
                {({ Choice }) => (
                  <Choice
                    label="People sign up for"
                    items={[
                      { value: "date", label: "Any date, or all of them" },
                      { value: "class", label: "The whole class" }
                    ]}
                  />
                )}
              </form.AppField>
              <SignUpFields form={form} />
            </CardContent>
          </Card>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
