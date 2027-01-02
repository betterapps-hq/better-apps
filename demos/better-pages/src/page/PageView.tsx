import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { useEffectEvent, useEffect, useRef, useState } from "react"
import { CommentsPanel } from "../comments/CommentsPanel"
import { usePageComments } from "../comments/usePageComments"
import { ButtonLink } from "../components/ButtonLink"
import { useSavePage } from "../pages/useSavePage"
import { styleOf } from "../people/inks"
import { isMember } from "../people/person"
import { Pointers } from "../people/Pointers"
import { useInkOf } from "../people/useInkOf"
import { usePagePeople } from "../people/useRoom"
import { useSharePointing } from "../people/useSharePointing"
import type { Caret } from "../roomRules"
import { canComment } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { usePageText } from "../text/usePageText"
import { PageEditor } from "./PageEditor"
import { TopBar } from "./TopBar"
import { useShareInSpace } from "./useShareInSpace"

interface PageViewProps {
  pageId: string
  /** A comment thread to open with it. */
  threadId: string | undefined
}

/** A page with everyone who has it open. Text and activity share one room. */
export function PageView({ pageId, threadId }: PageViewProps) {
  const { viewer } = useSpace()
  const inkOf = useInkOf()
  const surface = useRef<HTMLElement>(null)
  const save = useSavePage(pageId)
  const { doc, status, canWrite, handle } = usePageText(pageId, save)
  const { update, typing, onInput, ...here } = usePagePeople(pageId)
  const [pointing, setPointing] = useState(false)
  // Everyone's caret shows, and only the ones of people who may write count as writing.
  const writer = canWrite ? doc.clientID : null
  useEffect(() => update({ writer }), [update, writer])
  const others = here.others.filter(isMember)
  const comments = usePageComments({ pageId, threadId, others, share: update })
  const shareInSpace = useShareInSpace({ pageId, writer })
  // Keep only the final position for each pending editor batch. New edits may
  // keep arriving while the previous batch is acknowledged.
  const waiting = useRef<Caret[]>([])
  const publishCaret = (caret: Caret) => {
    update({ caret })
    shareInSpace(caret)
  }
  const publishWaiting = useEffectEvent(publishCaret)
  useEffect(() => {
    let previous = handle.status().outcome
    const stop = handle.subscribe(() => {
      const { outcome, state } = handle.status()
      if (state === "blocked") {
        waiting.current = []
      }
      if (previous === outcome) {
        return
      }
      previous = outcome
      if (outcome.kind === "committed") {
        const caret = waiting.current.shift()
        if (caret) {
          publishWaiting(caret)
        }
      }
    })
    return () => {
      stop()
      waiting.current = []
    }
  }, [handle])
  const shareCaret = (caret: Caret) => {
    setPointing(false)
    if (pointing) {
      update({ isPointing: false })
    }
    const { pending } = handle.status()
    if (pending) {
      waiting.current[pending - 1] = caret
    } else {
      publishCaret(caret)
    }
  }
  useSharePointing(surface, pointing, (isPointing) => {
    setPointing(isPointing)
    update({ isPointing })
  })

  if (status === "refused") {
    return (
      <Empty className="whole-screen">
        <EmptyHeader>
          <EmptyTitle>You can’t open this page</EmptyTitle>
          <EmptyDescription>Someone deleted it, or you’re not in its space anymore.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <ButtonLink to="/">Go to your pages</ButtonLink>
        </EmptyContent>
      </Empty>
    )
  }
  return (
    <div className="stage" style={styleOf(inkOf(viewer.id))} data-comments={comments.isOpen || undefined}>
      <TopBar pageId={pageId} text={status} here={{ ...here, others }} typing={typing} comments={comments} />
      <div className="page-desk">
        <main ref={surface} id="main" tabIndex={-1} className="page-surface">
          {status === "opening" ? (
            <output className="quiet">Opening the page…</output>
          ) : (
            <PageEditor
              // A change of role means other tools.
              key={String(canWrite)}
              doc={doc}
              canWrite={canWrite}
              canComment={canComment({ roles: [viewer.role] })}
              others={others}
              comments={comments}
              onType={onInput}
              onChange={save}
              onCaret={shareCaret}
            />
          )}
        </main>
        <Pointers pageId={pageId} surface={surface} />
      </div>
      <CommentsPanel comments={comments} />
    </div>
  )
}
