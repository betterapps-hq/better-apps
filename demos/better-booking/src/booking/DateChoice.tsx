import { RadioGroupItem } from "@buildkitgg/shadcn"
import { useId, type ReactNode } from "react"

interface DateChoiceProps {
  /** The date's id. */
  value: string
  /** When it is. */
  children: ReactNode
  /** What's left on it, such as "3 seats left". */
  about: string
  isDisabled?: boolean
}

/** One of a class's dates, to pick from a group. */
export function DateChoice({ value, children, about, isDisabled }: DateChoiceProps) {
  const id = useId()
  return (
    <li className="date-choice" data-disabled={isDisabled || undefined}>
      <RadioGroupItem id={id} value={value} disabled={isDisabled} />
      <label htmlFor={id}>
        <span className="date-choice-words">{children}</span>
        <span className="date-choice-about muted">{about}</span>
      </label>
    </li>
  )
}
