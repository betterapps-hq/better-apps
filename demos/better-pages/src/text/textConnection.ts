// Keeps a tab's copy of a page in step with the page's room, through everything that can happen to the connection: dropping,
// dying without a word while the computer sleeps, and being refused.
import { BetterAppsClientError } from "better-apps/client"
import type { Doc } from "yjs"
import { ping } from "./protocol"
import type { OpenedText } from "./textFeature"
import { createTextLink, isFromRoom, type TextLink } from "./textLink"

/**
 * How a page's text is doing: `opening` until it's here, `refused` when this tab may not have it, and otherwise
 * whether the room has saved what was written in this tab.
 */
export type TextStatus = "opening" | "saved" | "saving" | "reconnecting" | "refused"

export interface TextConnectionOptions {
  /** The tab's copy. It takes changes while there's no connection too, and the room gets them later. */
  doc: Doc
  /** Asks the app's server to let this tab in. */
  open(signal: AbortSignal): Promise<OpenedText>
  onStatus(status: TextStatus): void
  /** The room has what was written in this tab so far. It says so again after each reconnect. */
  onSaved?: (() => void) | undefined
  /** Makes each connection. Tests pass their own. */
  createLink?: typeof createTextLink | undefined
}

/** Answers that asking again can't change. */
const final = new Set(["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "INVALID_INPUT"])
/**
 * Milliseconds the app's server has to let this tab in: longer with each failure. The first tries are short, since the
 * browser may send them over another connection that died with this one, and only finds out by giving up on it.
 */
const patience = (failures: number) => Math.min(15_000, 4000 * 2 ** failures)
/** Milliseconds of writing that are confirmed together. */
const saveMs = 250
/** Milliseconds something has to be wrong before anyone is told. */
const worryMs = 1000
/** Milliseconds between checks. A tab that only reads learns from them that its connection died, and they wake no room. */
const checkMs = 10_000

/** A wait that doubles with each failure, at random within half of it, so tabs don't all come back at once. */
const backoff = (failures: number) => (0.5 + Math.random() / 2) * Math.min(15_000, 500 * 2 ** failures)

/**
 * Connects a tab's copy to the page's room. Call what it returns when someone leaves the page: the connection stays
 * until the room has saved everything they wrote, and closing the tab before that asks them first.
 */
export function connectText({
  doc,
  open,
  onStatus,
  onSaved,
  createLink = createTextLink
}: TextConnectionOptions): () => void {
  const stopping = new AbortController()
  const { signal } = stopping
  let status: TextStatus = "opening"
  let link: TextLink | null = null
  let isSynced = false
  let isAsking = false
  let isLeft = false
  let failures = 0
  /** Changes made in this tab, and how many of them the room has saved. */
  let written = 0
  let saved = 0
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let worryTimer: ReturnType<typeof setTimeout> | undefined
  let worry: TextStatus = status

  /** Whether something written in this tab could still get lost. */
  const isBehind = () => status !== "refused" && saved < written

  const show = (next: TextStatus) => {
    clearTimeout(worryTimer)
    worryTimer = undefined
    if (next !== status) {
      status = next
      onStatus(next)
    }
  }
  /** Shows trouble once it has lasted, so a short wait doesn't flicker. More trouble doesn't start the wait again. */
  const showIfItLasts = (next: TextStatus) => {
    worry = next
    worryTimer ??= setTimeout(() => show(worry), worryMs)
  }

  /** Asks the room to confirm what's written so far. */
  const confirm = () => {
    clearTimeout(saveTimer)
    saveTimer = undefined
    if (!link || !isSynced) {
      return
    }
    showIfItLasts("saving")
    link.ask(String(written))
  }

  const stopOnceSaved = () => {
    if (!isLeft || isBehind()) {
      return
    }
    stopping.abort()
    doc.off("update", changed)
    clearInterval(checking)
    for (const timer of [saveTimer, retryTimer, worryTimer]) {
      clearTimeout(timer)
    }
    link?.close()
    link = null
  }

  const failed = () => {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, backoff(failures))
    failures += 1
  }

  const events = {
    synced() {
      isSynced = true
      failures = 0
      confirm()
    },
    answered(message: string) {
      if (message !== ping.response) {
        saved = Number(message)
        show("saved")
        if (saved > 0) {
          onSaved?.()
        }
        stopOnceSaved()
      }
    },
    gone() {
      link = null
      isSynced = false
      if (status !== "opening") {
        showIfItLasts("reconnecting")
      }
      failed()
    }
  }

  const connect = async () => {
    if (link || isAsking || status === "refused") {
      return
    }
    clearTimeout(retryTimer)
    isAsking = true
    try {
      const opened = await open(AbortSignal.any([signal, AbortSignal.timeout(patience(failures))]))
      if (!signal.aborted) {
        link = createLink(doc, opened, events)
      }
    } catch (error) {
      if (signal.aborted) {
        return
      }
      if (error instanceof BetterAppsClientError && final.has(error.code)) {
        show("refused")
        stopOnceSaved()
      } else {
        failed()
      }
    } finally {
      isAsking = false
    }
  }

  /** Finds out whether the connection still works. A tab or computer that slept often never hears that it closed. */
  const check = () => {
    if (!link) {
      void connect()
    } else if (isSynced) {
      link.ask(ping.request)
    }
  }

  const changed = (_update: Uint8Array, origin: unknown) => {
    if (!isFromRoom(origin)) {
      written += 1
      saveTimer ??= setTimeout(confirm, saveMs)
    }
  }

  doc.on("update", changed)
  window.addEventListener("online", check, { signal })
  window.addEventListener("focus", check, { signal })
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check(), { signal })
  window.addEventListener("beforeunload", (event) => isBehind() && event.preventDefault(), { signal })
  const checking = setInterval(check, checkMs)
  void connect()

  return () => {
    isLeft = true
    stopOnceSaved()
  }
}
