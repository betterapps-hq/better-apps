import { Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { withForm } from "../forms/useAppForm"
import { usePlaces } from "../lib/usePlaces"
import { useViewer } from "../session/useViewer"
import { valuesOf } from "./classForm"

/** What a class is, who hosts it and where. */
export const AboutCard = withForm({
  defaultValues: valuesOf(null, ""),
  render: function AboutCard({ form }) {
    const { people } = useViewer()
    const places = usePlaces()
    return (
      <Card>
        <CardHeader>
          <h2>Details</h2>
        </CardHeader>
        <CardContent className="stack gap-6">
          <form.AppField name="title">
            {({ Text }) => <Text label="Name" placeholder="Beginner guitar" required maxLength={80} />}
          </form.AppField>
          <form.AppField name="description">
            {({ Text }) => (
              <Text label="Description" placeholder="Chords, strumming and a first song." maxLength={300} />
            )}
          </form.AppField>
          <div className="field-pair">
            <form.AppField name="hostId">
              {({ Choice }) => (
                <Choice label="Host" items={people.map(({ id, name }) => ({ value: id, label: name }))} />
              )}
            </form.AppField>
            <form.AppField name="place">{({ Place }) => <Place places={places} />}</form.AppField>
          </div>
        </CardContent>
      </Card>
    )
  }
})
