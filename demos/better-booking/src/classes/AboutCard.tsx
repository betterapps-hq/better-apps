import { Card, CardContent } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { checkCount, checkGiven } from "../forms/checks"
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
            <InputField
              form={form}
              name="title"
              label="Name"
              placeholder="Beginner guitar"
              required
              validators={{ onSubmit: checkGiven("Enter a name.") }}
              maxLength={80}
            />
            <form.AppField name="hostId">
              {({ Choice }) => (
                <Choice label="Host" items={people.map(({ id, name }) => ({ value: id, label: name }))} />
              )}
            </form.AppField>
            <InputField
              form={form}
              name="capacity"
              label="Seats"
              type="number"
              min={1}
              required
              validators={{ onSubmit: checkGiven("Enter how many can come.", checkCount()) }}
            />
          </div>
          <InputField
            form={form}
            name="description"
            label="Description"
            placeholder="Chords, strumming and a first song."
            maxLength={300}
          />
          {isNew && <DatesFields form={form} />}
        </CardContent>
      </Card>
    )
  }
})
