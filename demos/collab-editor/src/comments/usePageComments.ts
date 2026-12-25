import { useThread, useThreadCounts, useThreads } from "@better-apps/comments/react"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import type { CommentTypes, PageRoomTypes } from "../appTypes"
import type { Someone } from "../people/person"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { pageSubject } from "../subjects"
import type { MarkedWords } from "./commentMarks"
import { useReloadComments } from "./useReloadComments"
import { withOpened } from "./withOpened"
import type { Words } from "./wordsAnchor"

export type CommentStatus = "open" | "resolved"

type Threads = ReturnType<typeof useThreads<CommentTypes>>
export type Thread = Threads["threads"][number]

interface PageCommentsOptions {
  pageId: string
  /** The thread the page opened with. */
  threadId: string | undefined
  others: readonly (Pick<Someone, "id"> & { metadata: { said: number } | null })[]
  share(changes: Partial<PageRoomTypes["metadata"]>): void
}

/** The words a thread is about, as they were when it started. */
export const wordsOf = ({ anchorKind, anchor }: Pick<Thread, "anchorKind" | "anchor">) =>
  anchorKind === "words" ? (anchor as Words) : null

/** A new thread's words are marked before it has an id. */
const draftId = "draft"

/** The comments on a page: its threads, which one is open, and the words someone is about to comment on. */
export function usePageComments({ pageId, threadId, others, share }: PageCommentsOptions) {
  const subject = pageSubject(pageId)
  const open = useThreads<CommentTypes>(subject, { status: "open", order: "created" })
  const resolved = useThreads<CommentTypes>(subject, { status: "resolved", order: "created" })
  const counts = useThreadCounts<CommentTypes>("page", [pageId])[pageId]
  const [isOpen, setOpen] = useState(threadId !== undefined)
  const [activeId, setActiveId] = useState<string | null>(threadId ?? null)
  // Read on its own too, since a mention can link to a thread that's further down than its list has loaded.
  const { thread: active } = useThread<CommentTypes>(activeId)
  const opened = active?.subjectId === pageId ? active : null
  const openThreads = withOpened(open.threads, "open", opened)
  const resolvedThreads = withOpened(resolved.threads, "resolved", opened)
  const [draft, setDraft] = useState<Words | null>(null)
  const [picked, setPicked] = useState<CommentStatus | null>(null)
  const { announce } = useSpaceRoom()
  const said = useRef(0)
  const reload = useReloadComments(pageId)

  // Comments have no live connection of their own, so whoever changes them says so in the page's room.
  const news = others.map(({ id, metadata }) => `${id} ${metadata?.said ?? 0}`).join()
  const heard = useRef<string>(undefined)
  const listen = useEffectEvent(() => {
    const before = new Set(heard.current?.split(","))
    const isNews = others.some(
      ({ id, metadata }) => (metadata?.said ?? 0) > 0 && !before.has(`${id} ${metadata?.said}`)
    )
    if (heard.current !== undefined && isNews) {
      reload()
    }
    heard.current = news
  })
  useEffect(() => listen(), [news])

  // The comments came with what the viewer could do then, so a new role means reading them again.
  const { role } = useSpace().viewer
  const roleBefore = useRef(role)
  const followRole = useEffectEvent(() => {
    if (roleBefore.current !== role) {
      roleBefore.current = role
      setDraft(null)
      reload()
    }
  })
  useEffect(() => followRole(), [role])

  const marked: MarkedWords[] = [...openThreads, ...resolvedThreads].flatMap((thread) => {
    const words = wordsOf(thread)
    const isActive = isOpen && thread.id === activeId
    return words && (thread.status === "open" || isActive)
      ? [{ threadId: thread.id, anchor: words.anchor, head: words.head, isActive }]
      : []
  })
  if (draft) {
    marked.push({ threadId: draftId, anchor: draft.anchor, head: draft.head, isActive: true })
  }

  return {
    pageId,
    open: () => setOpen(true),
    isOpen,
    openThreads: { ...open, threads: openThreads },
    resolvedThreads: { ...resolved, threads: resolvedThreads },
    openCount: counts?.open ?? 0,
    resolvedCount: counts ? counts.total - counts.open : 0,
    status: picked ?? (opened?.status === "resolved" ? "resolved" : "open"),
    /** Shows the open or the resolved threads. */
    show: (status: CommentStatus) => {
      setPicked(status)
      setActiveId(null)
    },
    activeId: isOpen ? activeId : null,
    openThread: (id: string | null) => {
      if (id !== draftId) {
        setOpen(true)
        setPicked(null)
        setActiveId(id)
        setDraft(null)
      }
    },
    close: () => {
      setOpen(false)
      setActiveId(null)
      setDraft(null)
      setPicked(null)
    },
    /** The words of a comment that isn't written yet. */
    draft,
    start: (words: Words) => {
      setOpen(true)
      setPicked("open")
      setActiveId(null)
      setDraft(words)
    },
    dropDraft: () => setDraft(null),
    marked,
    /** Reads the threads again, since one that's resolved or reopened only leaves the list it was in by itself. */
    reload,
    /** Tells everyone else that the viewer changed the comments. */
    announce: () => {
      said.current += 1
      share({ said: said.current })
      announce()
    }
  }
}

export type PageComments = ReturnType<typeof usePageComments>
