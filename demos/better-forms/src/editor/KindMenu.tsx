import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@buildkitgg/shadcn"
import { kindDetails } from "../questions/kindDetails"
import { questionKinds, type Question } from "../questions/question"
import { useQuestions } from "./useQuestions"

interface KindMenuProps {
  question: Question
  id?: string
}

const items = questionKinds.map((value) => ({ value, label: kindDetails(value).label }))

/** What kind of question it is. */
export function KindMenu({ question: { id, kind }, id: controlId }: KindMenuProps) {
  const { setKind } = useQuestions()
  return (
    <Select items={items} value={kind} onValueChange={(picked) => picked && setKind(id, picked)}>
      <SelectTrigger id={controlId} className="kind-menu" aria-label={controlId ? undefined : "Kind of question"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {questionKinds.map((value) => {
          const { label, icon: Icon } = kindDetails(value)
          return (
            <SelectItem key={value} value={value}>
              <Icon className="icon muted" />
              {label}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
