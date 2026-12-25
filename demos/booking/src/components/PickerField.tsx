import { Button, Field, FieldLabel, Popover, PopoverContent, PopoverTrigger } from "@buildkitgg/shadcn"
import { ChevronDownIcon } from "lucide-react"
import { useId, type ReactNode } from "react"

interface PickerFieldProps {
  label: string
  icon: ReactNode
  /** What's picked, in words. */
  value: string
  isEmpty?: boolean
  /** What opens under it. */
  children: ReactNode
}

/** A field that opens something to pick with, such as a calendar. */
export function PickerField({ label, icon, value, isEmpty, children }: PickerFieldProps) {
  const id = useId()
  return (
    <Field>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {label}
      </FieldLabel>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              id={id}
              variant="outline"
              className="picker-button"
              aria-labelledby={`${id}-label ${id}`}
              data-empty={isEmpty || undefined}
            />
          }
        >
          {icon}
          <span>{value}</span>
          <ChevronDownIcon />
        </PopoverTrigger>
        <PopoverContent className="picker-content" align="start">
          {children}
        </PopoverContent>
      </Popover>
    </Field>
  )
}
