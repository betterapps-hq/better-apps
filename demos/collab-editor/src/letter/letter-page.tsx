import { usePresence, useTyping } from "@better-apps/presence/react"
import { useCallback, useRef, type CSSProperties } from "react"
import { subjectOf, type Letter } from "../letters"
import { Notice } from "../notice"
import { colorsOf, type LetterTypes } from "../people/person"
import { Pointers } from "../people/pointers"
import { useSharePointing } from "../people/use-share-pointing"
import type { Caret } from "../room-rules"
import { useLetterText } from "../text/use-letter-text"
import { LetterEditor } from "./letter-editor"
import { TopBar } from "./top-bar"

interface LetterPageProps {
  letter: Letter
}

/** A letter with everyone who has it open. Presence says who they are and where, and the text comes on its own. */
export function LetterPage({ letter }: LetterPageProps) {
  const page = useRef<HTMLElement>(null)
  const { doc, status } = useLetterText(letter.id)
  const subject = subjectOf(letter)
  const { update, ...here } = usePresence<LetterTypes>(subject, {
    metadata: { caret: null, isPointing: false, writer: doc.clientID }
  })
  const { people: typing, onInput } = useTyping<LetterTypes>(subject)
  const shareCaret = useCallback((caret: Caret) => update({ caret, isPointing: false }), [update])
  const sharePointing = useCallback((isPointing: boolean) => update({ isPointing }), [update])
  useSharePointing(page, here.me?.metadata?.isPointing ?? false, sharePointing)

  if (status === "refused") {
    return (
      <Notice title="You can’t open this letter">
        <p>Ask whoever wrote it for a link that lets you write with them.</p>
      </Notice>
    )
  }
  return (
    <div className="stage" style={here.me ? colorsOf(here.me) : ({} as CSSProperties)}>
      <TopBar text={status} here={here} typing={typing} />
      <div className="desk">
        <main ref={page} className="page">
          {status === "opening" ? (
            <output className="opening">Opening the letter…</output>
          ) : (
            <LetterEditor doc={doc} others={here.others} onType={onInput} onCaret={shareCaret} />
          )}
        </main>
        <Pointers letter={letter} page={page} />
      </div>
    </div>
  )
}
