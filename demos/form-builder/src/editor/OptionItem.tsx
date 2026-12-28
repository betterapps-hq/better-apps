import { Button, Input } from "@buildkitgg/shadcn"
import { useSortable } from "@dnd-kit/react/sortable"
import { longestOption, type QuestionOption } from "../questions/question"
import { GripButton } from "./GripButton"
import { OptionIconMenu } from "./OptionIconMenu"

interface OptionItemProps {
  option: QuestionOption
  at: number
  of: number
  /** Whether it can have a small picture. */
  hasIcon: boolean
  onChange: (changed: Partial<QuestionOption>) => void
  onMove: (to: number) => void
  /** Goes on to the next one. */
  onNext: () => void
  /** Gives back whether what was pasted was a list, which is then in already. */
  onPaste: (text: string) => boolean
  onRemove: () => void
}

/** One of the answers to pick from. */
export function OptionItem({ option, at, of, hasIcon, onChange, onMove, onNext, onPaste, onRemove }: OptionItemProps) {
  const { id, label, icon } = option
  const { ref, handleRef } = useSortable({ id, index: at })
  const name = label || `option ${at + 1}`
  return (
    <li ref={ref} className="option-row">
      <GripButton handleRef={handleRef} name={name} at={at} of={of} onMove={onMove} />
      {hasIcon && <OptionIconMenu name={name} icon={icon} onPick={(picked) => onChange({ icon: picked })} />}
      <Input
        id={id}
        aria-label={`Option ${at + 1}`}
        maxLength={longestOption}
        value={label}
        onChange={({ target }) => onChange({ label: target.value })}
        onPaste={(event) => {
          if (onPaste(event.clipboardData.getData("text/plain"))) {
            event.preventDefault()
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            onNext()
          } else if (event.key === "Backspace" && !label && of > 1) {
            event.preventDefault()
            onRemove()
          }
        }}
      />
      <Button
        variant="ghost"
        className="button-quiet button-sm option-remove"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      >
        Remove
      </Button>
    </li>
  )
}
