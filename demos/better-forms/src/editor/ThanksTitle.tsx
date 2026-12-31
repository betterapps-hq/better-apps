import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { useEffect, useRef, type KeyboardEvent } from "react"
import { readyQuestions } from "../forms/formContent"
import { fromTitleWords, splitTitle, toTitleWords } from "../forms/thanksWords"
import type { Question } from "../questions/question"
import { QuestionPicture } from "../questions/QuestionPicture"
import { useFormDraft } from "./useFormDraft"

const longest = 200

/** The kinds whose answer reads well in a sentence. */
const isShort = ({ kind }: Question) => kind !== "file" && kind !== "agreement" && kind !== "longText"

/** The title of the thank-you page. An answer in it is written as `{Your name}`, and drawn as a chip. */
export function ThanksTitle() {
  const { draft, change } = useFormDraft()
  const box = useRef<HTMLInputElement>(null)
  const drawn = useRef<HTMLDivElement>(null)
  const questions = readyQuestions(draft).filter(isShort)
  const words = toTitleWords(draft.thanks.title, questions)

  useEffect(() => box.current?.focus({ preventScroll: true }), [])

  const write = (typed: string) =>
    change((before) => ({
      ...before,
      thanks: { ...before.thanks, title: fromTitleWords(typed, questions).slice(0, longest) }
    }))

  /** Changes part of the title, and puts the cursor behind it. */
  function replace(from: number, to: number, instead: string) {
    write(`${words.slice(0, from)}${instead}${words.slice(to)}`)
    const at = from + instead.length
    setTimeout(() => {
      box.current?.focus()
      box.current?.setSelectionRange(at, at)
    })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const { selectionStart: from, selectionEnd: to } = event.currentTarget
    if (event.key !== "Backspace" || from === null || from !== to) {
      return
    }
    // Deleting an answer takes all of it, not only its last letter.
    const last = splitTitle(words.slice(0, from), questions).at(-1)
    if (last?.isAnswer) {
      event.preventDefault()
      replace(from - last.text.length, from, "")
    }
  }

  return (
    <div className="chip-box">
      <div className="chip-line">
        <div ref={drawn} className="chip-drawn" aria-hidden="true">
          {splitTitle(words, questions).map(({ text, isAnswer }, at) =>
            isAnswer ? (
              <span key={at} className="chip">
                <span className="chip-edge">{"{"}</span>
                {text.slice(1, -1)}
                <span className="chip-edge">{"}"}</span>
              </span>
            ) : (
              <span key={at}>{text}</span>
            )
          )}
        </div>
        <Input
          ref={box}
          aria-label="Title of the thank-you page"
          placeholder="Thank you"
          maxLength={longest}
          value={words}
          onChange={({ target }) => write(target.value)}
          onKeyDown={handleKeyDown}
          onScroll={({ currentTarget }) => {
            if (drawn.current) {
              drawn.current.scrollLeft = currentTarget.scrollLeft
            }
          }}
        />
      </div>
      {questions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger className="chip-add">
            <PlusIcon className="icon" />
            An answer
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="is-sheet-on-phone">
            <p className="menu-title">Put an answer in the title</p>
            {questions.map((question) => (
              <DropdownMenuItem
                key={question.id}
                onClick={() => {
                  const at = box.current?.selectionStart ?? words.length
                  const gap = at > 0 && !/\s$/.test(words.slice(0, at)) ? " " : ""
                  replace(at, box.current?.selectionEnd ?? at, `${gap}{${question.title}}`)
                }}
              >
                <QuestionPicture question={question} />
                {question.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
