import { openDay } from "../../test/openDay"
import { windowOf } from "../../test/window"
import { preview, sampleDoc, viewers } from "./roomData"

const noop = () => undefined
const saved = { pending: 0, outcome: { kind: "committed" } }
const handle = { status: () => saved, subscribe: () => noop }

export function usePageText(pageId: string) {
  const viewer = windowOf().browser
  return {
    doc: sampleDoc(pageId),
    handle,
    status: preview.reconnecting ? "reconnecting" : "saved",
    canWrite: viewer === openDay.ada || viewer === openDay.grace || viewer === openDay.dorothy
  }
}

// Pointer overlays have no incoming cursor stream in a static preview.
const empty = { canPublish: false, visibleOthers: [], others: [] }
const pointers = { open: () => noop, subscribe: () => noop, snapshot: () => empty, move: noop }
export const useRoom = () => pointers

export function usePeople(ref: { subjectType: string; subjectId: string }) {
  const others = viewers
    .filter(({ pageId }) => ref.subjectType === "space" || ref.subjectId === pageId)
    .map(({ reader, pageId, caret }, index) => ({
      ...reader,
      type: "user",
      userId: reader.id,
      status: "present",
      metadata: { pageId, caret, writer: caret ? index + 2 : null, isPointing: false, said: 0, revision: 0 }
    }))
  return { connection: "open", others, typing: [], update: noop, onInput: noop }
}

export const usePagePeople = (subjectId: string) => usePeople({ subjectType: "page", subjectId })
