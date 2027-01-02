import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react"
import { useCallback, useRef, useMemo, type CSSProperties, type RefObject } from "react"
import type { Doc } from "yjs"
import { extensionsFor } from "../editor/extensions"
import { spotOf } from "../editor/geometry"
import { findCaret } from "../editor/sharedCaret"
import { useOnPage } from "../editor/useOnPage"
import { titleOf, type PageSummary } from "../pages/page"
import { LiveMarks } from "../people/LiveMarks"
import type { Someone } from "../people/person"
import { useWriterInks } from "../people/useWriterInks"
import { usePageText } from "../text/usePageText"
import { useLatestWriter } from "./useLatestWriter"

interface LivePageProps {
  page: PageSummary
  /** Everyone writing in it. */
  writers: readonly Someone[]
  /** Which heading its title is. */
  level?: "h1" | "h2"
}

const editorProps = { attributes: { class: "page-text", "aria-label": "Page", role: "document" } }

/**
 * A page to watch and not to change: its title and the part of it that's being written, with everyone's carets. Until
 * its text is here, what the lists know of it shows.
 */
export function LivePage({ page, writers, level: Heading = "h2" }: LivePageProps) {
  const { doc, status } = usePageText(page.id)
  if (status === "opening" || status === "refused") {
    return <Preview page={page} level={Heading} />
  }
  return <LiveText key={doc.guid} page={page} writers={writers} level={Heading} doc={doc} />
}
function Preview({ page, level: Heading = "h2" }: Pick<LivePageProps, "page" | "level">) {
  return (
    <>
      <Heading className="live-title">{titleOf(page)}</Heading>
      <div className="live-page" data-clips>
        <div className="page-text">
          {page.words.split("\n", 6).map((words, index) => (
            <p key={index}>{words}</p>
          ))}
        </div>
      </div>
    </>
  )
}
function LiveText({ doc, page, writers, level: Heading = "h2" }: LivePageProps & { doc: Doc }) {
  const extensions = useMemo(() => extensionsFor(doc), [doc])
  const editor = useEditor(
    {
      extensions,
      editable: false,
      immediatelyRender: false,
      shouldRerenderOnTransaction: false,
      editorProps
    },
    [doc]
  )
  const inks = useWriterInks(writers)
  const frame = useRef<HTMLDivElement>(null)
  const title = useEditorState({ editor, selector: ({ editor: now }) => now?.state.doc.firstChild?.textContent })
  if (!editor) {
    return <Preview page={page} level={Heading} />
  }
  return (
    <>
      <Heading className="live-title">{titleOf({ title: title ?? page.title })}</Heading>
      <div className="live-page" ref={frame} data-clips style={inks}>
        <Following editor={editor} writers={writers} frame={frame} />
      </div>
    </>
  )
}

interface FollowingProps extends Pick<LivePageProps, "writers"> {
  editor: Editor
  frame: RefObject<HTMLElement | null>
}

/** The text, moved so whoever wrote last is in view. */
function Following({ editor, writers, frame }: FollowingProps) {
  const latest = useLatestWriter(writers)
  const caret = latest?.metadata?.caret
  // The title is drawn on its own, so nobody's caret can be shown in it.
  const read = useCallback(
    ({ state, view }: Editor) => {
      const inText = (person: Someone) => {
        const range = person.metadata?.caret && findCaret(state, person.metadata.caret)
        return range ? state.doc.resolve(range.head).parent.type.name !== "title" : false
      }
      const range = caret && findCaret(state, caret)
      const isShown = range && state.doc.resolve(range.head).parent.type.name !== "title"
      const room = frame.current?.clientHeight ?? 0
      const most = Math.max(0, view.dom.offsetHeight - room)
      const spot = isShown ? spotOf(view, range.head) : null
      return {
        up: spot ? Math.round(Math.min(most, Math.max(0, spot.y - room * 0.45))) : 0,
        // How much of the page is below what shows.
        hidden: most,
        ids: writers.filter(inText).map(({ id }) => id)
      }
    },
    [caret, writers, frame]
  )
  const { up, hidden, ids } = useOnPage(editor, read) ?? { up: 0, hidden: 0, ids: [] }
  return (
    <div
      className="live-text sheet"
      data-above={up > 0 || undefined}
      data-below={up < hidden || undefined}
      style={{ "--up": `${-up}px` } as CSSProperties}
    >
      <EditorContent editor={editor} />
      <LiveMarks editor={editor} others={writers.filter(({ id }) => ids.includes(id))} />
    </div>
  )
}
