import { isBefore } from "date-fns"
import { useState } from "react"
import type { CopyNote } from "../server/copies.server"
import { stateOf, type CopyState } from "./copyState"
import { useCopyNotes } from "./useCopyNotes"
import { useWebhookDeliveries, useWebhookDelivery, type Copy, type CopyApp } from "./webhooks"

/** How many copies are read at a time. */
const pageSize = 100

/** A copy, with how it is and what it's of. */
export interface ListedCopy {
  copy: Copy
  state: CopyState
  /** `null` for a test, and `undefined` while it isn't known. */
  note: CopyNote | null | undefined
}

/** What waited when someone turned an app on. */
interface Resumed {
  at: Date
  copies: readonly Copy[]
  /** Whether more waited than was read by then. */
  hasMore: boolean
}

/** Whether a copy waited for an app that was turned on, going by how it is now. */
const hasWaited = ({ createdAt, status, lastAttempt }: Copy, { at }: Resumed) =>
  isBefore(createdAt, at) && (status === "pending" || (lastAttempt !== null && isBefore(at, lastAttempt.startTime)))

/**
 * An app's copies, newest first, and how many of them arrived. While the app is off, the list has only what's missing,
 * and once someone turns it on, only what was missing then. The copy that someone opened can be older than what's listed.
 */
export function useAppCopies(app: CopyApp, openId: string | undefined) {
  const all = useWebhookDeliveries({ destinationId: app.id, limit: pageSize })
  const late = useWebhookDeliveries({ destinationId: app.id, status: ["pending", "failed"], limit: pageSize })
  const asked = useWebhookDelivery(openId ?? null)
  const [isShowingAll, setShowingAll] = useState(false)
  /** What waited when someone turned the app on, until they leave the page. */
  const [resumed, setResumed] = useState<Resumed | null>(null)
  if (resumed?.hasMore) {
    // The rest joins once it's read, which is when some of the others arrived.
    const known = new Set(resumed.copies.map(({ id }) => id))
    const rest = late.deliveries.filter((copy) => !known.has(copy.id) && hasWaited(copy, resumed))
    if (rest.length > 0) {
      setResumed({ ...resumed, copies: [...resumed.copies, ...rest] })
    }
  }

  const own = asked.delivery?.destinationId === app.id ? [asked.delivery] : []
  const latest = new Map<string, Copy>([...own, ...late.deliveries, ...all.deliveries].map((copy) => [copy.id, copy]))
  const { notes, isReading } = useCopyNotes([...latest.values()].map(({ event }) => event.id))
  // Once everything is here for the first time, so nothing on the page changes its place right after someone opens it.
  const [isReady, setReady] = useState(false)
  if (!isReady && !isReading && [all, late, asked].every(({ state }) => state !== "loading")) {
    setReady(true)
  }
  const toListed = (copy: Copy): ListedCopy => ({
    copy,
    state: stateOf(app, copy, resumed?.at),
    note: notes.get(copy.event.id)
  })
  // A test says nothing about whether answers arrive.
  const isCounted = ({ note }: ListedCopy) => note !== null

  // One that just went out isn't shown until it's known what it's of, a moment later.
  const isShown = ({ note }: ListedCopy) => note !== undefined || !isReading
  const listed = all.deliveries.map(toListed).filter(isShown)
  const opened = openId === undefined ? undefined : latest.get(openId)
  const missing = late.deliveries.map(toListed).filter((each) => isCounted(each) && each.state !== "sending")
  // One that's in neither list anymore has arrived, since the other list has everything that hasn't. When isn't known.
  const asItIs = (copy: Copy): Copy =>
    latest.get(copy.id) ?? (late.hasMore ? copy : { ...copy, status: "delivered", lastAttempt: null })
  const waited = (resumed?.copies ?? []).map((copy) => toListed(asItIs(copy)))
  const hasMoreToGo = resumed?.hasMore === true && late.hasMore
  const isOff = app.status !== "enabled"
  const some = isOff ? missing : waited
  const isShort = some.length > 0 && !isShowingAll
  const why = isOff ? ("missing" as const) : ("resumed" as const)
  return {
    isReady,
    copies: isShort ? some : listed,
    /** The copy that someone opened, also when the list doesn't have it. */
    opened: opened && [toListed(opened)].find(isShown),
    /** Why the list has only some of them, if it does. */
    only: isShort ? why : null,
    /** Whether it leaves any out. */
    hasOthers: isShort && (listed.length > some.length || all.hasMore),
    arrived: listed.filter((each) => isCounted(each) && each.state === "arrived").length,
    missing,
    /** How many go out by themselves once the app is on. */
    waiting: missing.filter(({ copy }) => copy.status === "pending").length,
    /** How many of those that waited still have to arrive. */
    toGo: Math.max(waited.filter(({ state }) => state !== "arrived").length, hasMoreToGo ? 1 : 0),
    hasMoreToGo,
    /** Whether there are more that arrived, or that are missing, than were counted. */
    hasMoreArrived: all.hasMore,
    hasMoreMissing: late.hasMore,
    isResumed: waited.length > 0 && !isOff,
    resume: () =>
      setResumed({
        at: new Date(),
        copies: missing.filter(({ copy }) => copy.status === "pending").map(({ copy }) => copy),
        hasMore: late.hasMore
      }),
    showAll: () => setShowingAll(true),
    loadMore: !isShort && all.hasMore ? all.loadMore : null,
    state: all.state,
    refresh: all.refresh
  }
}

export type AppCopies = ReturnType<typeof useAppCopies>
