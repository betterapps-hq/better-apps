import { Card, CardContent } from "@buildkitgg/shadcn"
import { withForm } from "../forms/useAppForm"
import { useViewer } from "../session/useViewer"
import { valuesOf } from "./classForm"
import { DatesFields } from "./DatesFields"

/** What a class is, who hosts it and how many can come. A new one gets its dates here too. */
export const AboutCard = withForm({
  defaultValues: valuesOf(null, ""),
  props: { isNew: false },
  render: function AboutCard({ form, isNew }) {
    const { people } = useViewer()
    return (
      <Card>
        <CardContent className="stack gap-6">
          <div className="class-basics">
            <form.AppField name="title">
              {({ Text }) => <Text label="Name" placeholder="Beginner guitar" required maxLength={80} />}
            </form.AppField>
            <form.AppField name="hostId">
              {({ Choice }) => (
                <Choice label="Host" items={people.map(({ id, name }) => ({ value: id, label: name }))} />
              )}
            </form.AppField>
            <form.AppField name="capacity">
              {({ Text }) => <Text label="Seats" type="number" min={1} required />}
            </form.AppField>
          </div>
          <form.AppField name="description">
            {({ Text }) => (
              <Text label="Description" placeholder="Chords, strumming and a first song." maxLength={300} />
            )}
          </form.AppField>
          {isNew && <DatesFields form={form} />}
        </CardContent>
      </Card>
    )
  }
})
