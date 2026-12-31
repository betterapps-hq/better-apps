import { toast } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { focusSoon } from "../lib/focusSoon"
import { readList } from "../questions/guessKind"
import { longestOption, mostOptions, newOption, type Question, type QuestionOption } from "../questions/question"
import { OptionItem } from "./OptionItem"
import { SortableList } from "./SortableList"
import { useQuestions } from "./useQuestions"

/** The answers people can pick from. */
export function OptionList({ question: { id: questionId, kind, options } }: { question: Question }) {
  const { edit } = useQuestions()
  const setOptions = (changed: QuestionOption[]) => edit(questionId, { options: changed })
  const isFull = options.length >= mostOptions

  function add(at = options.length) {
    if (isFull) {
      return
    }
    const option = newOption()
    setOptions(options.toSpliced(at, 0, option))
    focusSoon(option.id)
  }

  function remove(option: QuestionOption) {
    const at = options.indexOf(option)
    const next = options[at - 1] ?? options[at + 1]
    setOptions(options.filter((each) => each !== option))
    focusSoon(next?.id ?? `${questionId}-add`)
  }

  function moveTo(id: string, to: number) {
    const moved = options.find((option) => option.id === id)
    if (moved) {
      setOptions(options.filter((option) => option !== moved).toSpliced(to, 0, moved))
    }
  }

  /** Puts a pasted list in, one option for each line, as far as they fit. Gives back whether it was one. */
  function paste(option: QuestionOption, text: string): boolean {
    const labels = readList(text)
    if (labels.length < 2) {
      return false
    }
    const isEmpty = !option.label.trim()
    const room = mostOptions - options.length + (isEmpty ? 1 : 0)
    const added = labels.slice(0, room).map((label) => newOption(label.slice(0, longestOption)))
    setOptions(options.toSpliced(options.indexOf(option) + (isEmpty ? 0 : 1), isEmpty ? 1 : 0, ...added))
    focusSoon(added.at(-1)?.id ?? option.id)
    if (added.length < labels.length) {
      toast.add({
        title: `Added ${added.length} of ${labels.length} options. A question can have up to ${mostOptions}.`
      })
    }
    return true
  }

  return (
    <div className="option-list">
      <SortableList label="Options" className="option-rows" onMove={moveTo}>
        {options.map((option, at) => (
          <OptionItem
            key={option.id}
            option={option}
            at={at}
            of={options.length}
            hasIcon={kind === "oneChoice"}
            onChange={(changed) =>
              setOptions(options.map((each) => (each === option ? { ...option, ...changed } : each)))
            }
            onMove={(to) => moveTo(option.id, to)}
            onNext={() => add(at + 1)}
            onPaste={(text) => paste(option, text)}
            onRemove={() => remove(option)}
          />
        ))}
      </SortableList>
      {!isFull && (
        <div className="option-add">
          <button type="button" id={`${questionId}-add`} className="add-option" onClick={() => add()}>
            <PlusIcon className="icon" />
            Add an option
          </button>
          <span className="muted small">or paste a list, one on each line</span>
        </div>
      )}
    </div>
  )
}
