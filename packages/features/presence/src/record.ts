// One record's room on a page: what this tab shares, when it says so, and what it does with the room's answers.
import { BetterAppsClientError } from "better-apps/client"
import type { Activity } from "./activity.js"
import type { PresenceRecord, Subject } from "./client.js"
import { createConnection } from "./connection.js"
import { openDirect } from "./direct.js"
import type { ConnectResult } from "./feature.js"
import { limits, sizeProblem, typingPlace } from "./limits.js"
import type { PageSocketConstructor } from "./local.js"
import type { AwayAfter, CursorSignal, JsonObject, PageMessage, RoomMessage, Sends, Status } from "./protocol.js"
import { createValues } from "./values.js"
import { createView, type ReadPlace } from "./view.js"

/** What every record's room on a page shares. */
export interface RecordContext {
  join(input: Subject & { tab: string }, signal: AbortSignal): Promise<ConnectResult>
  WebSocket(): PageSocketConstructor
  activity: Activity
  /** Names this browser tab, so joining again takes the place of its earlier connection. */
  tab: string
}

type Part = "signal" | "status" | "used" | "metadata" | "cursor" | "selection" | "typing"

/** Milliseconds between a page's messages while someone keeps typing. */
const typingEveryMs = 1500
/** Milliseconds without movement after which a mouse was resting. */
const restMs = 100
const longestTimeout = 2 ** 31 - 1

/** Joins one record's room for a page, once something on it asks to. */
export function createRecord(subject: Subject, { join, WebSocket, activity, tab }: RecordContext) {
  const values = createValues()
  const view = createView(values.current)
  let peer: ReturnType<typeof openDirect> = null
  let signal: CursorSignal | undefined
  let expires: ReturnType<typeof setTimeout> | undefined
  let isDirect = false
  let queued = false
  let starting: object | null = null
  let holders = 0
  let unwatch: (() => void) | null = null
  let isWelcome = false
  let awayAfter: AwayAfter = { idle: 300, hidden: 0 }
  /** Whether others see this person's cursor, selection and values from this tab, as the room last said. */
  let isCurrent = true
  let rate: number = limits.defaultRate.page
  /** What the room last heard from this tab, so nothing goes twice. */
  let told: { status?: Status; cursor?: string; selection?: string } = {}
  const outbox = new Set<Part>()
  let sentAt = 0
  let sending: ReturnType<typeof setTimeout> | "soon" | null = null
  let readCursor: ReadPlace | null = null
  /** When the mouse last moved, and when it started to, on this page's clock. */
  let movedAt = 0
  let movingSince = 0
  let readSelection: ReadPlace | null = null
  let typingIn: string | null = null
  let typedAt = 0
  let awayTimer: ReturnType<typeof setTimeout> | undefined

  /** Whether this tab counts as in use, and when that ends unless someone uses it. */
  const statusNow = (): { status: Status; until: number } => {
    const { idle, hidden } = awayAfter
    const hiddenSince = activity.hiddenSince()
    const until = Math.min(
      idle === false ? Infinity : activity.usedAt() + idle * 1000,
      hidden === false || hiddenSince === null ? Infinity : hiddenSince + hidden * 1000
    )
    return { status: until <= Date.now() ? "away" : "present", until }
  }

  /** The place to send when it isn't the one the room has. */
  const newPlace = (part: "cursor" | "selection", read: ReadPlace | null, isOn: boolean) => {
    if (!isOn || !outbox.has(part)) {
      return undefined
    }
    const place = read?.() ?? null
    const json = JSON.stringify(place)
    if (json === told[part] || json.length > limits.placeBytes) {
      return undefined
    }
    told[part] = json
    return place
  }

  /** Everything that changed since the last message, always the latest of it. */
  const compose = (sends: Sends): PageMessage => {
    const message: PageMessage = {}
    const { status } = statusNow()
    if (outbox.has("status") && status !== told.status) {
      message.status = status
      told.status = status
    }
    if (outbox.has("used") && !isCurrent) {
      message.used = true
    }
    // Even when the room sends only some keys: the schema may work those out from any value, and only the room runs it.
    if (outbox.has("metadata") && sends.metadata !== false && values.current() && values.hasUnsent()) {
      message.metadata = values.send()
    }
    // Remove any last managed position while this tab sends directly.
    const cursor = newPlace("cursor", isDirect ? null : readCursor, sends.cursors)
    const selection = newPlace("selection", readSelection, sends.textSelections)
    return {
      ...message,
      ...(cursor === undefined ? {} : { cursor: cursor && { ...cursor, at: movedAt, since: movingSince } }),
      ...(selection === undefined ? {} : { selection }),
      ...(outbox.has("typing") && sends.typing ? { typing: typingIn } : {})
    }
  }

  const flush = () => {
    sending = null
    const sends = view.sends()
    // Everything goes again once the room welcomes this tab.
    if (!isWelcome || !sends || !connection.writable()) {
      return
    }
    if (signal) {
      const pending = signal
      signal = undefined
      outbox.delete("signal")
      sentAt = Date.now()
      connection.send({ signal: pending })
      if (outbox.size) {
        share()
      }
      return
    }
    const message = compose(sends)
    outbox.clear()
    if (Object.keys(message).length > 0) {
      sentAt = Date.now()
      connection.send(message)
    }
  }

  /** Sends parts together with whatever else changes at once, at most as often as the room lets a page. */
  const share = (...parts: Part[]) => {
    for (const part of parts) {
      outbox.add(part)
    }
    // While a command is in flight, keep the latest state here, before assigning metadata sequence numbers.
    if (sending !== null || !connection.writable()) {
      return
    }
    const delay = sentAt + Math.ceil(1000 / rate) - Date.now()
    if (delay > 0) {
      sending = setTimeout(flush, delay)
    } else {
      // Combine changes in this turn without adding a timer tick to an idle pointer.
      sending = "soon"
      queueMicrotask(() => {
        if (sending === "soon") {
          flush()
        }
      })
    }
  }

  const sendCursor = () => {
    if (!isDirect) {
      share("cursor")
      return
    }
    if (queued) {
      return
    }
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!isDirect || !isWelcome || !isCurrent || !view.sends()?.cursors || statusNow().status !== "present") {
        return
      }
      const place = readCursor?.() ?? null
      peer?.send(place && { ...place, at: movedAt, since: movingSince })
    })
  }

  const stopPeer = () => {
    signal = undefined
    outbox.delete("signal")
    peer?.close()
    peer = null
  }
  const readPeer = (message: RoomMessage) => {
    const { others, sends, me } = view.store.getSnapshot()
    const other = others[0]
    if (
      message.peer !== undefined ||
      !isCurrent ||
      !sends?.cursors ||
      others.length !== 1 ||
      other?.status === "away" ||
      me?.status === "away" ||
      (peer && peer.id !== other?.id)
    ) {
      stopPeer()
    }
    if (
      message.peer &&
      isCurrent &&
      sends?.cursors &&
      others.length === 1 &&
      other?.id === message.peer.id &&
      me?.type === "user" &&
      other.type === "user" &&
      other.status !== "away" &&
      me.status !== "away"
    ) {
      peer = openDirect(message.peer, {
        signal(next) {
          signal = next
          share("signal")
        },
        cursor: view.receiveCursor,
        changed(direct) {
          isDirect = direct
          view.transport(direct)
          delete told.cursor
          if (isWelcome) {
            share("cursor")
            if (direct) {
              sendCursor()
            }
          }
        }
      })
    }
    if (message.signal) {
      peer?.signal(message.signal)
    }
  }

  /** Tells the room when this tab starts or stops being in use, and looks again when that would end by itself. */
  const watchStatus = () => {
    clearTimeout(awayTimer)
    const { status, until } = statusNow()
    if (status !== told.status) {
      share("status")
    }
    if (status === "present" && until !== Infinity) {
      awayTimer = setTimeout(watchStatus, Math.min(until - Date.now(), longestTimeout))
    }
  }

  const noticed = (used: boolean) => {
    if (used) {
      connection.used()
      if (isWelcome && !isCurrent) {
        share("used")
      }
    } else if (activity.hiddenSince() === null) {
      connection.shown()
    }
    // Hiding the tab can end its time sooner than the timer expects. Using it only puts that off.
    if (!used || told.status !== statusNow().status) {
      watchStatus()
    }
  }

  const readSends = (before: Sends | null, next: Sends) => {
    // The room forgets what it stops sending, so whatever comes back on is shared again.
    if (!next.cursors) {
      delete told.cursor
    }
    if (!next.textSelections) {
      delete told.selection
    }
    if (before && JSON.stringify(next.metadata) !== JSON.stringify(before.metadata)) {
      values.resend()
    }
    share("cursor", "selection", "metadata")
  }

  /** Takes the room's answers about this tab's values, and returns the error to show. */
  const readAnswers = ({ accepted, rejected }: RoomMessage): BetterAppsClientError | null => {
    if (accepted !== undefined) {
      values.accept(accepted)
      return null
    }
    if (rejected && values.reject(rejected.seq)) {
      share("metadata")
    } else if (rejected) {
      return new BetterAppsClientError("INVALID_INPUT", rejected.message, { status: 400, issues: rejected.issues })
    }
    return view.error()
  }

  const read = (message: RoomMessage) => {
    if (message.welcome) {
      stopPeer()
      clearTimeout(expires)
      expires = setTimeout(stopPeer, message.welcome.expiresIn)
    }
    const before = view.sends()
    isCurrent = message.current ?? isCurrent
    rate = message.rate ?? rate
    view.read(message)
    if (message.sends) {
      readSends(before, message.sends)
    }
    if (message.resend) {
      told = {}
      values.resend()
      share("status", "cursor", "selection", "metadata")
    }
    let error = readAnswers(message)
    if (message.welcome) {
      isWelcome = true
      awayAfter = message.welcome.awayAfter
      error = null
      watchStatus()
    }
    if ((message.welcome || message.resend) && !isCurrent && activity.hasFocus()) {
      share("used")
    }
    view.publish({ connection: "open", error })
    readPeer(message)
  }

  const connection = createConnection({
    join: async (signal) => join({ ...subject, tab }, signal),
    WebSocket,
    events: {
      // Shared at once, so others see it as soon as they see this person, and because some browsers never hear that a
      // connection closed unless they sent something on it.
      opened() {
        const { status } = statusNow()
        told = { status }
        outbox.clear()
        values.resend()
        sentAt = Date.now()
        connection.send(values.current() ? { status, metadata: values.send() } : { status })
      },
      received: read,
      writable() {
        if (outbox.size) {
          share()
        }
      },
      dropped() {
        isWelcome = false
        stopPeer()
        clearTimeout(expires)
        view.dropped()
      },
      refused(error) {
        isWelcome = false
        stopPeer()
        clearTimeout(expires)
        view.refused(error)
      }
    }
  })

  const update = (changes: object) => {
    const problem = sizeProblem(JSON.stringify({ ...values.current(), ...changes }))
    if (problem) {
      view.publish({ error: new BetterAppsClientError("INVALID_INPUT", problem, { status: 400 }) })
      return
    }
    values.change(changes as JsonObject)
    share("metadata")
    view.publish()
  }

  const enter = () => {
    unwatch = activity.subscribe(noticed)
    connection.start()
  }
  const leave = () => {
    unwatch?.()
    unwatch = null
    isWelcome = false
    stopPeer()
    clearTimeout(expires)
    connection.stop()
    clearTimeout(awayTimer)
    if (sending !== "soon" && sending !== null) {
      clearTimeout(sending)
    }
    sending = null
    outbox.clear()
    typingIn = null
    values.clear()
    view.clear()
  }

  const { store, cursors, selections, typing } = view
  const record: PresenceRecord = {
    store,
    cursors,
    selections,
    typing,
    open() {
      holders += 1
      if (!unwatch) {
        enter()
      }
      let isHeld = true
      return () => {
        if (!isHeld) {
          return
        }
        isHeld = false
        holders -= 1
        // One view of the record often takes over from another at once, so the room is left only when nothing did.
        setTimeout(() => {
          if (holders === 0 && unwatch) {
            starting = null
            leave()
          }
        })
      }
    },
    start(metadata) {
      starting ??= metadata
      if (values.current() === null) {
        update(metadata)
      }
    },
    update,
    shareCursor(read, at = performance.now()) {
      // A mouse that moves reports it every few milliseconds, so after this long it had rested.
      movingSince = at - movedAt > restMs ? at : movingSince
      movedAt = at
      readCursor = read
      sendCursor()
    },
    shareSelection(read) {
      readSelection = read
      share("selection")
    },
    type(where = "") {
      const at = typingPlace(where)
      const now = Date.now()
      if (typingIn !== at || now - typedAt >= typingEveryMs) {
        typingIn = at
        typedAt = now
        share("typing")
      }
    },
    stopTyping(where = "") {
      if (typingIn === typingPlace(where)) {
        typingIn = null
        share("typing")
      }
    }
  }

  return {
    record,
    /** Leaves and joins again, as whoever is signed in now. */
    reset() {
      if (unwatch) {
        leave()
        enter()
        if (starting) {
          update(starting)
        }
      }
    }
  }
}
