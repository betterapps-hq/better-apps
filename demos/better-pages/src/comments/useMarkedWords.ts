import type { Editor } from "@tiptap/react"
import { useEffect, useRef } from "react"
import { findMark, markWords, type MarkedWords } from "./commentMarks"
import type { PageComments } from "./usePageComments"

/** Marks the words of the open threads in the page, and scrolls to those of a thread when it's opened. */
export function useMarkedWords(editor: Editor, { marked, activeId }: Pick<PageComments, "marked" | "activeId">) {
  // Threads are new objects after each load, and most of the time they say the same.
  const words = JSON.stringify(marked)
  const shownId = useRef<string | null>(null)

  useEffect(() => {
    markWords(editor, JSON.parse(words) as MarkedWords[])
    const mark = activeId && shownId.current !== activeId ? findMark(editor, activeId) : null
    if (mark) {
      shownId.current = activeId
      const { top, bottom } = mark.getBoundingClientRect()
      if (top < 90 || bottom > window.innerHeight * 0.8) {
        mark.scrollIntoView({
          block: "center",
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
        })
      }
    } else if (!activeId) {
      shownId.current = null
    }
  }, [editor, words, activeId])
}
