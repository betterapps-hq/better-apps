import type { ReactNode } from "react"
import { optionIcons } from "../../questions/optionIcons"
import type { QuestionOption } from "../../questions/question"

interface OptionLabelProps {
  option: QuestionOption
  /** What picks it. */
  children: ReactNode
}

/** One of the answers to pick from. All of it can be pressed. */
export function OptionLabel({ option, children }: OptionLabelProps) {
  const Icon = option.icon ? optionIcons[option.icon]?.icon : undefined
  return (
    <label className="option">
      {children}
      {Icon && <Icon className="icon" />}
      <span className="option-words">{option.label}</span>
    </label>
  )
}
