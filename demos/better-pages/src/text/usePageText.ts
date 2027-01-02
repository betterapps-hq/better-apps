import { useCollaboration, useDocument } from "@better-apps/collaboration/react"
import { documentOf, type Status } from "@better-apps/collaboration/yjs"
import { useEffect, useEffectEvent, useState } from "react"
import { Doc } from "yjs"
import { useRoom } from "../people/useRoom"
import { pageSubject } from "../subjects"

export type TextStatus = "opening" | "saved" | "saving" | "reconnecting" | "refused" | "blocked"

export function textStatus(status: Status, reconnecting: boolean): TextStatus {
  if (status.state === "blocked") {
    return status.canRead ? "blocked" : "refused"
  }
  if (!status.confirmed) {
    return "opening"
  }
  if (reconnecting) {
    return "reconnecting"
  }
  return status.pending ? "saving" : "saved"
}

export function usePageText(pageId: string, onSaved?: () => void) {
  const room = useRoom(pageSubject(pageId))
  const state = useCollaboration(room)
  const handle = documentOf(room)
  const current = useDocument(room, handle)
  const [empty] = useState(() => new Doc())
  const [view, setView] = useState<Doc | null>(null)
  const saved = useEffectEvent(() => onSaved?.())
  const generation = current.canRead ? current.confirmed?.generation : undefined
  const blocked = current.state === "blocked"
  useEffect(() => {
    if (!generation) {
      return
    }
    let stopped = false
    let close: (() => void) | undefined
    void handle.ready().then(
      () => {
        if (stopped || !handle.status().confirmed) {
          return
        }
        const doc = new Doc()
        const detach = handle.bind(doc)
        setView(doc)
        close = () => {
          detach()
          setView(null)
          doc.destroy()
        }
      },
      () => undefined
    )
    return () => {
      stopped = true
      close?.()
      if (handle.status().pending) {
        void handle.flush().then(
          () => saved(),
          () => undefined
        )
      }
    }
  }, [handle, generation, blocked])
  useEffect(() => {
    if (!current.pending) {
      return
    }
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [current.pending])
  useEffect(() => {
    if (current.outcome.kind === "committed") {
      saved()
    }
  }, [current.outcome])
  const status = textStatus(current, state.showReconnecting)
  return {
    doc: view ?? empty,
    handle,
    status: (!view || !generation) && status !== "refused" ? ("opening" as const) : status,
    canWrite: current.canEdit
  }
}
