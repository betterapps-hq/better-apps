import { Textarea } from "@buildkitgg/shadcn"
import { SwitchLine } from "../components/SwitchLine"
import type { FormContent } from "../forms/formContent"
import { ThanksTitle } from "./ThanksTitle"
import { useFormDraft } from "./useFormDraft"

/** What people see once their answer is in. */
export function ThanksSettings() {
  const { draft, change } = useFormDraft()
  const { message, showsAnswers, allowsChanges } = draft.thanks
  const set = (changed: Partial<FormContent["thanks"]>) =>
    change((before) => ({ ...before, thanks: { ...before.thanks, ...changed } }))
  return (
    <div className="question-work">
      <ThanksTitle />
      <Textarea
        aria-label="Message on the thank-you page"
        placeholder="What happens next?"
        rows={2}
        maxLength={1000}
        value={message}
        onChange={({ target }) => set({ message: target.value })}
      />
      <div className="thanks-switches">
        <SwitchLine
          label="Show what they answered"
          isOn={showsAnswers}
          onChange={(isOn) => set({ showsAnswers: isOn })}
        />
        <SwitchLine
          label="They can change it until the form closes"
          isOn={allowsChanges}
          onChange={(isOn) => set({ allowsChanges: isOn })}
        />
      </div>
    </div>
  )
}
