// A page's connection to a record's room, through everything that can happen to it: joining, checking access again
// halfway through its time, dropping, and being refused.
import { BetterAppsClientError } from "better-apps/client"
import type { ConnectResult } from "./feature.js"
import { limits } from "./limits.js"
import type { PageSocket, PageSocketConstructor } from "./local.js"
import { ping, subprotocol, ticketPrefix, type ClosingReason, type PageMessage, type RoomMessage } from "./protocol.js"

/** What a connection tells the record it's for. */
export interface ConnectionEvents {
  /** A WebSocket opened, so whatever is sent from now on goes to it. The room's welcome follows. */
  opened(): void
  received(message: RoomMessage): void
  /** The connection dropped, or the server couldn't be reached. It's trying again. */
  dropped(): void
  refused(error: BetterAppsClientError): void
}

interface Link {
  socket: PageSocket
  isOpen: boolean
  isGone: boolean
  closing: ClosingReason | null
  heardAt: number
  /** What came before the welcome: answers to the values this page shares as soon as it connects. */
  early: RoomMessage[]
  timers: ReturnType<typeof setTimeout>[]
}

/** Codes that asking again can't change. */
const final = new Set(["UNAUTHENTICATED", "NOT_FOUND", "FORBIDDEN", "INVALID_INPUT"])
/** Milliseconds to wait for a room's welcome. */
const patience = 15_000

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

  const tryIn = (ms: number, reason: typeof waitingFor) => {
    clearTimeout(timer)
    waitingFor = reason
    timer = setTimeout(attempt, ms)
  }

  const drop = (link: Link | null) => {
    if (!link || link.isGone) {
      return
    }
    link.isGone = true
    link.timers.forEach(clearTimeout)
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

  /** Pings, which keep the connection open and show that it still works. */
  const keepAlive = (link: Link) => {
    let askedAt = 0
    const beat = () => {
      if (link.heardAt < askedAt) {
        gone(link)
        return
      }
      askedAt = Date.now()
      link.socket.send(ping.request)
      link.timers.push(setTimeout(beat, limits.pingEveryMs))
    }
    link.timers.push(setTimeout(beat, limits.pingEveryMs))
  }

  const welcomed = (link: Link, expiresIn: number) => {
    const before = active
    next = null
    active = link
    drop(before)
    failures = 0
    waitingFor = null
    link.timers.splice(0).forEach(clearTimeout)
    keepAlive(link)
    clearTimeout(timer)
    // Halfway through, so there's time to try again when the server can't be reached.
    timer = setTimeout(attempt, expiresIn * between(0.45, 0.55))
  }

  const read = (link: Link, data: unknown) => {
    link.heardAt = Date.now()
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
    const socket = new WebSocket(addressOf(url), [subprotocol, `${ticketPrefix}${ticket}`])
    const link: Link = { socket, isOpen: false, isGone: false, closing: null, heardAt: 0, early: [], timers: [] }
    next = link
    link.timers.push(setTimeout(() => gone(link), patience))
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
    }
  }

  const retry = () => {
    if (waitingFor === "network") {
      void attempt()
    }
  }

  return {
    start() {
      isRunning = true
      failures = 0
      if (typeof window !== "undefined") {
        window.addEventListener("online", retry)
      }
      void attempt()
    },
    stop() {
      isRunning = false
      leave()
      if (typeof window !== "undefined") {
        window.removeEventListener("online", retry)
      }
    },
    /** Someone used this tab, so it takes its place back from a newer one. */
    used() {
      if (waitingFor === "use") {
        void attempt()
      }
    },
    send(message: PageMessage) {
      const link = next?.isOpen ? next : active
      link?.socket.send(JSON.stringify(message))
    }
  }
}
