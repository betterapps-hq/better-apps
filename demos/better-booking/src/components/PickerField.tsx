import { Button, Popover, PopoverContent, PopoverTrigger } from "@buildkitgg/shadcn"
import { FormField } from "@buildkitgg/shadcn-form-controls"
import { ChevronDownIcon } from "lucide-react"
import type { ReactNode } from "react"

interface PickerFieldProps {
  label: string
  icon: ReactNode
  /** What's picked, in words. */
  value: string
  /** What opens under it. */
  children: ReactNode
}

/** A field that opens something to pick with, such as a calendar. */
export function PickerField({ label, icon, value, children }: PickerFieldProps) {
  return (
    <FormField label={label}>
      {({ id, "aria-labelledby": labelId }) => (
        <Popover>
          <PopoverTrigger
            render={<Button id={id} variant="outline" className="picker-button" aria-labelledby={`${labelId} ${id}`} />}
          >
            {icon}
            <span>{value}</span>
            <ChevronDownIcon />
          </PopoverTrigger>
          <PopoverContent className="picker-content" align="start">
            {children}
          </PopoverContent>
        </Popover>
      )}
    </FormField>
  )
}
