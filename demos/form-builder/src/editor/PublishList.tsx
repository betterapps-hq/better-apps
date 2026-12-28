import { CheckCheckIcon, ListOrderedIcon, PaletteIcon, TypeIcon } from "lucide-react"
import type { FormChange } from "../forms/describeChanges"
import { count } from "../lib/words"
import { questionIcon } from "../questions/kindDetails"

interface PublishListProps {
  changes: readonly FormChange[]
  answers: number
}

const icons = { name: TypeIcon, look: PaletteIcon, thanks: CheckCheckIcon, order: ListOrderedIcon }

/** Everything people don't see yet. */
export function PublishList({ changes, answers }: PublishListProps) {
  return (
    <>
      <ul className="publish-list">
        {changes.map(({ subject, title, what }, at) => {
          const Icon = typeof subject === "string" ? icons[subject] : questionIcon(subject)
          return (
            <li key={at}>
              <span className="tile is-pen" aria-hidden="true">
                <Icon />
              </span>
              <span className="stack">
                <strong>{title}</strong>
                <span className="muted small">{what}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {answers > 0 && (
        <p className="muted small">
          {count(answers, "person has", "people have")} answered. Their answers stay as they are.
        </p>
      )}
    </>
  )
}
