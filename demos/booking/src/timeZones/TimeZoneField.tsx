import {
  Button,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  Field,
  FieldLabel
} from "@buildkitgg/shadcn"
import { useId, type ReactNode } from "react"

interface TimeZoneFieldProps {
  label?: string
  value: string
  onChange: (timeZone: string) => void
  isDisabled?: boolean
  icon?: ReactNode
  /** What the picked one is called, if that's not its whole name. */
  nameOf?: (timeZone: string) => string
}

const timeZones = Intl.supportedValuesOf("timeZone")

/** Such as "America/New York". */
export const timeZoneName = (timeZone: string) => timeZone.replaceAll("_", " ")

/** The part that people say, such as "New York". */
export const timeZoneCity = (timeZone: string) => timeZoneName(timeZone).split("/").at(-1)!

/** A time zone to search for by its city. */
export function TimeZoneField({
  label = "Time zone",
  value,
  onChange,
  isDisabled,
  icon,
  nameOf = timeZoneName
}: TimeZoneFieldProps) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox
        // The browser's own may have an older name, or be UTC, which isn't in the list.
        items={timeZones.includes(value) ? timeZones : [value, ...timeZones]}
        value={value}
        onValueChange={(next) => next !== null && onChange(next)}
        itemToStringLabel={timeZoneName}
        disabled={isDisabled}
        // So Enter picks the first match.
        autoHighlight
      >
        <ComboboxTrigger render={<Button id={id} variant="outline" className="combobox-button" />}>
          {icon}
          <span className="grow">
            <ComboboxValue>{nameOf}</ComboboxValue>
          </span>
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxInput showTrigger={false} aria-label="Search time zones" placeholder="Search for a city" />
          <ComboboxEmpty>No time zone matches that. Try a big city nearby.</ComboboxEmpty>
          <ComboboxList>
            {(timeZone: string) => (
              <ComboboxItem key={timeZone} value={timeZone}>
                {timeZoneName(timeZone)}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}
