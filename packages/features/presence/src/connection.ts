// A page's connection to a record's room, through everything that can happen to it: joining, checking access again
// halfway through its time, dropping, and being refused.
import { BetterAppsClientError } from "better-apps/client"
import { AppSyncSocket } from "./appsync.js"
import type { ConnectResult } from "./feature.js"
import { limits } from "./limits.js"
import type { PageSocket, PageSocketConstructor } from "./local.js"
import { ping, subprotocol, ticketPrefix, type ClosingReason, type PageMessage, type RoomMessage } from "./protocol.js"

/** What a connection tells the record it's for. */
export interface ConnectionEvents {
  /** A WebSocket opened, so whatever is sent from now on goes to it. The room's welcome follows. */
  opened(): void
  received(message: RoomMessage): void
  /** The transport can take the next set of changes. */
  writable(): void
  /** The connection dropped, or the server couldn't be reached. It's trying again. */
  dropped(): void
  refused(error: BetterAppsClientError): void
}

interface Link {
  socket: PageSocket
  isOpen: boolean
  isGone: boolean
  closing: ClosingReason | null
  /** When the room last said anything, and when it was last asked to. */
  heardAt: number
  askedAt: number
  /** Whether it's being checked because the page may have slept. */
  isDoubted: boolean
  /** What came before the welcome: answers to the values this page shares as soon as it connects. */
  early: RoomMessage[]
  /** Gives up on it, unless the room answers first. */
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Codes that asking again can't change. */
const final = new Set(["UNAUTHENTICATED", "NOT_FOUND", "FORBIDDEN", "INVALID_INPUT"])
/** Milliseconds to wait for the app's server to let this tab in, and then for the room's welcome. */
const patience = 15_000
/** Milliseconds to wait for a room's answer when someone is back at a page that may have slept. */
const answerMs = 3000
/** Milliseconds without a word from the room after which a page in use checks. A page that's awake hears its pings. */
const quietMs = limits.pingEveryMs + answerMs
/**
 * Milliseconds a page in use waits to try again, at most. It's longer than the random wait after a room closes, so its
 * pages still don't all come back at once.
 */
const inUseMs = 10_000

const between = (from: number, to: number) => from + Math.random() * (to - from)
/** A wait that doubles with each failure, at random within half of it, so pages that dropped together don't come back together. */
const backoff = (failures: number, first: number, most: number) =>
  between(0.5, 1) * Math.min(most, first * 2 ** Math.min(failures, 10))

/** A room's address as this page can open it. */
function addressOf(address: string): string {
  if (typeof location === "undefined" || !/^https?:$/.test(location.protocol)) {
    return address
  }
  const url = new URL(address, location.href)
  // Behind a proxy, an app can see plain requests for a page that's loaded over https, which may open only `wss:`.
  url.protocol = location.protocol === "https:" || /^(?:https|wss):$/.test(url.protocol) ? "wss:" : "ws:"
  return url.href
}

/** Connects a page to a room and keeps it connected until it's stopped. */
export function createConnection(options: {
  /** Asks the app's server to let this tab in. */
  join(signal: AbortSignal): Promise<ConnectResult>
  WebSocket: () => PageSocketConstructor
  events: ConnectionEvents
}) {
  const { join, events } = options
  let isRunning = false
  /** The connection the room welcomed. */
  let active: Link | null = null
  /** The one that's opening, to take its place. */
  let next: Link | null = null
  /** The request to join that's waiting for its answer. */
  let joining: AbortController | null = null
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  /** What a page that isn't connected waits for before it tries again. */
  let waitingFor: "network" | "room" | "use" | null = null
  let waitingSince = 0

  const outgoing = () => (next?.isOpen ? next : active)

  const tryIn = (ms: number, reason: typeof waitingFor) => {
    clearTimeout(timer)
    waitingFor = reason
    waitingSince = Date.now()
    timer = setTimeout(attempt, ms)
  }

  const drop = (link: Link | null) => {
    if (!link || link.isGone) {
      return
    }
    link.isGone = true
    clearTimeout(link.timer)
    try {
      link.socket.close()
    } catch {
      // It never opened.
    }
  }

  /** Leaves the room, and gives up on a connection that's on its way: the request for it, or one that's opening. */
  const leave = () => {
    joining?.abort()
    joining = null
    drop(next)
    next = null
    drop(active)
    active = null
    clearTimeout(timer)
    waitingFor = null
  }

  const refuse = (error: BetterAppsClientError) => {
    drop(active)
    active = null
    clearTimeout(timer)
    waitingFor = null
    events.refused(error)
  }

  const failed = (error: unknown) => {
    const code = error instanceof BetterAppsClientError ? error.code : ""
    if (final.has(code)) {
      refuse(error as BetterAppsClientError)
      return
    }
    const isBusy = code === "LIMIT_EXCEEDED" || code === "RATE_LIMITED"
    if (!active) {
      if (isBusy) {
        events.refused(error as BetterAppsClientError)
      } else {
        events.dropped()
      }
    }
    if (code === "LIMIT_EXCEEDED") {
      tryIn(between(50_000, 70_000), "room")
    } else {
      tryIn(isBusy ? backoff(failures, 10_000, 120_000) : backoff(failures, 1000, 30_000), isBusy ? "room" : "network")
    }
    failures += 1
  }

  /** A connection closed, or stopped answering. */
  const gone = (link: Link) => {
    if (link.isGone) {
      return
    }
    drop(link)
    const isOpening = link === next
    if (!isOpening && link !== active) {
      return
    }
    if (isOpening) {
      next = null
    } else {
      active = null
    }
    if (link.closing === "REPLACED" || link.closing === "RATE_LIMITED") {
      const message =
        link.closing === "REPLACED"
          ? "A newer tab took this one's place."
          : "This page sent more than its share. It joins again shortly."
      // The room means the tab, so whichever connection it closed, the other one goes too.
      leave()
      events.refused(new BetterAppsClientError(link.closing, message, { status: 0 }))
      if (link.closing === "REPLACED") {
        waitingFor = "use"
      } else {
        tryIn(backoff(failures, 10_000, 120_000), "room")
        failures += 1
      }
      return
    }
    if (isOpening) {
      failed(null)
      return
    }
    if (link.closing === "RENEWED" && next) {
      // This tab's new connection took its place, and its welcome is on the way.
      return
    }
    events.dropped()
    if (!next && !joining) {
      if (link.closing === "ENDED") {
        tryIn(between(1000, 3000), "network")
      } else {
        tryIn(backoff(failures, 1000, 30_000), "network")
        failures += 1
      }
    }
  }

  /** Pings, which keeps the connection open, and gives up on it when no answer has come by the time the next is due. */
  const beat = (link: Link, nextMs: number) => {
    link.askedAt = Date.now()
    link.socket.send(ping.request)
    clearTimeout(link.timer)
    link.timer = setTimeout(() => {
      if (link.heardAt < link.askedAt) {
        gone(link)
      } else {
        beat(link, limits.pingEveryMs)
      }
    }, nextMs)
  }

  /**
   * Finds out whether the connection still works. A tab or computer that slept often never hears that it closed, and
   * whatever a page sends on it is lost.
   */
  const check = () => {
    if (waitingFor === "network") {
      void attempt()
    } else if (active && !active.isDoubted) {
      active.isDoubted = true
      beat(active, answerMs)
    }
  }

  const welcomed = (link: Link, expiresIn: number) => {
    const before = active
    next = null
    active = link
    drop(before)
    failures = 0
    waitingFor = null
    clearTimeout(link.timer)
    link.timer = setTimeout(() => beat(link, limits.pingEveryMs), limits.pingEveryMs)
    clearTimeout(timer)
    // Halfway through, so there's time to try again when the server can't be reached.
    timer = setTimeout(attempt, expiresIn * between(0.45, 0.55))
  }

  const read = (link: Link, data: unknown) => {
    link.heardAt = Date.now()
    link.isDoubted = false
    if (link.isGone || typeof data !== "string" || data === ping.response) {
      return
    }
    const message = JSON.parse(data) as RoomMessage
    if (message.closing) {
      link.closing = message.closing
      gone(link)
      return
    }
    if (link === next) {
      if (!message.welcome) {
        link.early.push(message)
        return
      }
      welcomed(link, message.welcome.expiresIn)
    }
    if (link === active) {
      for (const each of [message, ...link.early.splice(0)]) {
        events.received(each)
      }
    }
  }

  const open = ({ url, ticket }: ConnectResult) => {
    const WebSocket = options.WebSocket()
    const socket = ticket.startsWith("appsync.")
      ? new AppSyncSocket(addressOf(url), ticket.slice("appsync.".length), WebSocket)
      : new WebSocket(addressOf(url), [subprotocol, `${ticketPrefix}${ticket}`])
    const link: Link = {
      socket,
      isOpen: false,
      isGone: false,
      closing: null,
      heardAt: 0,
      askedAt: 0,
      isDoubted: false,
      early: [],
      timer: undefined
    }
    next = link
    link.timer = setTimeout(() => gone(link), patience)
    if (socket instanceof AppSyncSocket) {
      socket.addEventListener("drain", () => {
        if (link === outgoing() && !link.isGone) {
          events.writable()
        }
      })
    }
    socket.addEventListener("open", () => {
      if (!link.isGone) {
        link.isOpen = true
        events.opened()
      }
    })
    socket.addEventListener("message", (event) => read(link, (event as MessageEvent<unknown>).data))
    socket.addEventListener("close", () => gone(link))
  }

  const attempt = async () => {
    if (!isRunning || joining || next) {
      return
    }
    clearTimeout(timer)
    waitingFor = null
    const request = new AbortController()
    joining = request
    // The answer can be lost for good, as when the computer slept meanwhile.
    const giveUp = setTimeout(() => {
      if (joining === request) {
        request.abort()
        joining = null
        failed(null)
      }
    }, patience)
    try {
      const grant = await join(request.signal)
      if (!request.signal.aborted) {
        joining = null
        open(grant)
      }
    } catch (error) {
      if (!request.signal.aborted) {
        joining = null
        failed(error)
      }
    } finally {
      clearTimeout(giveUp)
    }
  }

  return {
    start() {
      isRunning = true
      failures = 0
      if (typeof window !== "undefined") {
        window.addEventListener("online", check)
      }
      void attempt()
    },
    stop() {
      isRunning = false
      leave()
      if (typeof window !== "undefined") {
        window.removeEventListener("online", check)
      }
    },
    /** Someone used this tab, so it takes its place back from a newer one. */
    used() {
      const isQuiet = active
        ? Date.now() - active.heardAt > quietMs
        : waitingFor === "network" && Date.now() - waitingSince >= inUseMs
      if (waitingFor === "use") {
        void attempt()
      } else if (isQuiet) {
        check()
      }
    },
    /** The tab was hidden, and someone sees it again. */
    shown: check,
    writable() {
      const socket = outgoing()?.socket
      return !(socket instanceof AppSyncSocket) || socket.bufferedAmount === 0
    },
    send(message: PageMessage) {
      outgoing()?.socket.send(JSON.stringify(message))
    }
  }
}
