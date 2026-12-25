import { ChoiceField } from "../components/ChoiceField"
import { PlaceField } from "../components/PlaceField"
import { SwitchSetting } from "../components/SwitchSetting"
import { TextField } from "../components/TextField"
import { useViewer } from "../session/useViewer"
import type { ClassDraft } from "./classForm"
import { ClassSchedule } from "./ClassSchedule"

interface ClassFieldsProps {
  draft: ClassDraft
  places: readonly string[]
  onChange: (change: Partial<ClassDraft>) => void
  /** Whether it's a new class, whose dates come from the form. */
  isNew: boolean
}

export function ClassFields({ draft, places, onChange, isNew }: ClassFieldsProps) {
  const { people } = useViewer()
  const seats = (
    <TextField
      label="Seats"
      type="number"
      min={1}
      max={500}
      required
      value={draft.capacity ? String(draft.capacity) : ""}
      onChange={(next) => onChange({ capacity: Number(next) })}
    />
  )
  return (
    <>
      <TextField
        label="Name"
        placeholder="Beginner guitar"
        required
        maxLength={80}
        value={draft.title}
        onChange={(title) => onChange({ title })}
      />
      <div className="field-pair">
        <ChoiceField
          label="Host"
          items={people.map(({ id, name }) => ({ value: id, label: name }))}
          value={draft.hostId}
          onChange={(hostId) => onChange({ hostId })}
        />
        <PlaceField places={places} value={draft.location} onChange={(location) => onChange({ location })} />
      </div>
      {isNew ? (
        <ClassSchedule draft={draft} onChange={onChange}>
          {seats}
        </ClassSchedule>
      ) : (
        seats
      )}
      {isNew && (
        <ChoiceField
          label="People sign up for"
          items={[
            { value: "any", label: "Any date, or all of them" },
            { value: "whole", label: "The whole class" }
          ]}
          value={draft.bookedAsWhole ? "whole" : "any"}
          onChange={(next) => onChange({ bookedAsWhole: next === "whole" })}
        />
      )}
      <TextField
        label="Ask people"
        placeholder="Do you have a guitar?"
        hint="Optional. They answer it when they sign up."
        maxLength={200}
        value={draft.question}
        onChange={(question) => onChange({ question })}
      />
      <SwitchSetting
        title="Waitlist"
        about="When a seat opens, it goes to whoever has waited longest."
        isOn={draft.hasWaitlist}
        onChange={(hasWaitlist) => onChange({ hasWaitlist })}
      />
    </>
  )
}
