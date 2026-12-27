import { usePresence, useTyping } from "@better-apps/presence/react"
import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { useCallback, useEffect, useRef } from "react"
import type { PageRoomTypes } from "../appTypes"
import { CommentsPanel } from "../comments/CommentsPanel"
import { usePageComments } from "../comments/usePageComments"
import { useSavePage } from "../pages/useSavePage"
import { styleOf } from "../people/inks"
import { isMember } from "../people/person"
import { Pointers } from "../people/Pointers"
import { useInkOf } from "../people/useInkOf"
import { useSharePointing } from "../people/useSharePointing"
import type { Caret } from "../roomRules"
import { canComment } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { pageSubject } from "../subjects"
import { usePageText } from "../text/usePageText"
import { PageEditor } from "./PageEditor"
import { TopBar } from "./TopBar"
import { useShareInSpace } from "./useShareInSpace"

interface PageViewProps {
  pageId: string
  /** A comment thread to open with it. */
  threadId: string | undefined
}

/** A page with everyone who has it open. Presence says who they are and where, and the text comes on its own. */
export function PageView({ pageId, threadId }: PageViewProps) {
  const { viewer } = useSpace()
  const inkOf = useInkOf()
  const surface = useRef<HTMLElement>(null)
  const save = useSavePage(pageId)
  const { doc, status, canWrite } = usePageText(pageId, save)
  const subject = pageSubject(pageId)
  const { update, ...here } = usePresence<PageRoomTypes>(subject, {
    metadata: { caret: null, isPointing: false, writer: null, said: 0 }
  })
  // Everyone's caret shows, and only the ones of people who may write count as writing.
  const writer = canWrite ? doc.clientID : null
  useEffect(() => update({ writer }), [update, writer])
  const others = here.others.filter(isMember)
  const { people: typing, onInput } = useTyping<PageRoomTypes>(subject)
  const comments = usePageComments({ pageId, threadId, others, share: update })
  const shareInSpace = useShareInSpace({ pageId, writer })
  const shareCaret = (caret: Caret) => {
    update({ caret, isPointing: false })
    shareInSpace(caret)
  }
  const sharePointing = useCallback((isPointing: boolean) => update({ isPointing }), [update])
  useSharePointing(surface, here.me?.metadata?.isPointing ?? false, sharePointing)

  if (status === "refused") {
    return (
      <Empty className="whole-screen">
        <EmptyHeader>
          <EmptyTitle>You can’t open this page</EmptyTitle>
          <EmptyDescription>Someone deleted it, or you’re not in its space anymore.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link to="/" />}>
            Go to your pages
          </Button>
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
