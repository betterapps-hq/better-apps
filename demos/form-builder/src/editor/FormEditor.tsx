import { useWindowEvent } from "@mantine/hooks"
import { useEffect, useRef } from "react"
import { useIsPhone } from "../lib/useIsPhone"
import { AddRow } from "./AddRow"
import { AddSheet } from "./AddSheet"
import { FormHead } from "./FormHead"
import { PreviewStage } from "./PreviewStage"
import { QuestionPage } from "./QuestionPage"
import { QuestionRows } from "./QuestionRows"
import { ThanksCard } from "./ThanksCard"
import { useOpenPart } from "./useOpenPart"

/** What keeps the open part open when it's pressed. Rows open themselves. */
const working = ".is-open, .question-row, .add-row, .thanks-row"

/** The form as its team works on it, next to how people see it. */
export function FormEditor() {
  const parts = useOpenPart()
  const { open, question, close } = parts
  const isPhone = useIsPhone()
  const sheet = useRef<HTMLElement>(null)

  const openId = open?.id
  useEffect(() => {
    if (openId) {
      sheet.current?.querySelector(".is-open")?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    }
  }, [openId])

  // Pressing the page beside what's open is done with it. Menus and lists over the page don't count.
  useWindowEvent("click", ({ target }) => {
    if (open && !isPhone && target instanceof Element && sheet.current?.contains(target) && !target.closest(working)) {
      close()
    }
  })

  return (
    <div className="sides is-editor">
      <main id="main" className="editor" ref={sheet} tabIndex={-1}>
        <div className="sheet-card">
          <FormHead />
          <QuestionRows parts={parts} isPhone={isPhone} />
          <AddRow parts={parts} />
        </div>
        <ThanksCard parts={parts} isPhone={isPhone} />
      </main>
      <PreviewStage marked={open?.id} />
      {isPhone && question && !open?.isNew && <QuestionPage question={question} parts={parts} />}
      {isPhone && question && open?.isNew && <AddSheet question={question} parts={parts} />}
    </div>
  )
}
