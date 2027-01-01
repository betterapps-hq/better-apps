import { applyUpdate, encodeStateAsUpdate, encodeStateVector, type Doc } from "yjs"
import { ping } from "./protocol"
import type { TextLink, TextLinkEvents } from "./textLink"

export const remoteEdit = Symbol("page update")

export type Synchronize = (
  input: { pageId: string; vector: string; update?: string },
  options: { signal: AbortSignal }
) => Promise<{ vector: string; update: string; canWrite: boolean }>

function base64(bytes: Uint8Array) {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}
const bytes = (encoded: string) => Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))

/** One exchange at a time. Each acknowledgement covers only the edits sent in that exchange. */
export function syncLink(
  doc: Doc,
  pageId: string,
  canWrite: boolean,
  exchange: Synchronize,
  events: TextLinkEvents
): TextLink {
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false
  let requested: string | undefined
  let vector: Uint8Array | undefined

  function close() {
    controller.abort()
    clearTimeout(timer)
  }
  async function sync() {
    if (pending || signal.aborted) {
      return
    }
    clearTimeout(timer)
    pending = true
    const message = requested
    requested = undefined
    try {
      const writing = canWrite && vector && message !== undefined && Number(message) > 0
      const answer = await exchange(
        {
          pageId,
          vector: base64(encodeStateVector(doc)),
          ...(writing && { update: base64(encodeStateAsUpdate(doc, vector)) })
        },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }
      )
      if (signal.aborted) {
        return
      }
      if (answer.canWrite !== canWrite) {
        throw new Error("Page access changed")
      }
      const first = !vector
      vector = bytes(answer.vector)
      applyUpdate(doc, bytes(answer.update), remoteEdit)
      if (first) {
        events.synced()
      }
      if (message !== undefined) {
        events.answered(message === ping.request ? ping.response : message)
      }
      pending = false
      if (!signal.aborted) {
        timer = setTimeout(() => void sync(), requested !== undefined ? 0 : 750)
      }
    } catch {
      if (!signal.aborted) {
        close()
        events.gone()
      }
    }
  }
  void sync()
  return {
    ask(message) {
      if (message !== ping.request || requested === undefined) {
        requested = message
      }
      void sync()
    },
    close
  }
}
