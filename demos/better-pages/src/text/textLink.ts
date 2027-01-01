// One WebSocket to a page's room. Only this file and `pageRoom.ts` know that the two sides speak y-partyserver.
import YProvider from "y-partyserver/provider"
import { Awareness } from "y-protocols/awareness"
import type { Doc } from "yjs"
import { remoteEdit, syncLink, type Synchronize } from "./syncLink"
import type { OpenedText } from "./textFeature"

export interface TextLinkEvents {
  /** The tab and the room have each other's changes. From now on, changes go both ways by themselves. */
  synced(): void
  /** The room answered a message. */
  answered(message: string): void
  /** The connection closed or stopped answering. It's said once, and the link does nothing more. */
  gone(): void
}

export interface TextLink {
  /** Sends a message the room answers. Without an answer in time, the link is gone. */
  ask(message: string): void
  /** Closes the connection, without calling `gone`. */
  close(): void
}

/** Milliseconds to connect and get the text. */
const connectMs = 15_000
/** Milliseconds the room has to answer a message. */
const answerMs = 3000

/** Whether a change to the text came from the room, by the origin Yjs reports. */
export const isFromRoom = (origin: unknown) => origin === remoteEdit || origin instanceof YProvider

export function createTextLink(doc: Doc, opened: OpenedText, events: TextLinkEvents, sync?: Synchronize): TextLink {
  if ("pageId" in opened) {
    if (!sync) {
      throw new Error("Set up page synchronization.")
    }
    return syncLink(doc, opened.pageId, opened.canWrite, sync, events)
  }
  const { address, ticket } = opened
  const url = new URL(address, location.href)
  // y-partyserver also shares who's here. Presence does that, so this stays empty.
  const nobody = new Awareness(doc)
  nobody.setLocalState(null)
  const provider = new YProvider(url.host, "", doc, {
    protocol: url.protocol === "https:" ? "wss" : "ws",
    prefix: url.pathname,
    params: { ticket },
    awareness: nobody,
    disableBc: true,
    connect: false
  })
  let isOver = false
  let unanswered = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const close = () => {
    isOver = true
    clearTimeout(timer)
    // It would connect again by itself, but only once the browser hears that the old connection closed. That can take
    // minutes for one that died, so whoever made this link makes the next one.
    provider.destroy()
    nobody.destroy()
  }
  const gone = () => {
    if (!isOver) {
      close()
      events.gone()
    }
  }
  const giveUpAfter = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(gone, ms)
  }

  provider.on("sync", (isSynced: boolean) => {
    if (isSynced) {
      clearTimeout(timer)
      events.synced()
    }
  })
  provider.on("custom-message", (message: string) => {
    unanswered -= 1
    if (unanswered > 0) {
      giveUpAfter(answerMs)
    } else {
      clearTimeout(timer)
    }
    events.answered(message)
  })
  provider.on("connection-close", gone)
  giveUpAfter(connectMs)
  void provider.connect()

  return {
    ask(message) {
      if (unanswered === 0) {
        giveUpAfter(answerMs)
      }
      unanswered += 1
      provider.sendMessage(message)
    },
    close
  }
}
