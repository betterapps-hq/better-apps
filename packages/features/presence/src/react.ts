// React hooks for who's in a record's room and what they're doing there, with no UI: apps draw their own avatars,
// cursors and highlights.
import { elementAnchorFor, onLayoutChange, resolveAnchor, resolveText, textAnchorFor } from "@better-apps/anchors/dom"
import { useElement } from "@better-apps/anchors/react"
import { useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient, Store } from "better-apps/client"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import {
  createPresenceClient,
  type CursorPlace,
  type GlideStop,
  type JsonObject,
  type Person,
  type Place,
  type PresenceRecord,
  type PresenceState,
  type RecordTypes,
  type Subject
} from "./client.js"
import { typingPlace } from "./limits.js"

export * from "./client.js"

/**
 * The presence client for the nearest `BetterAppsProvider`. Each Better Apps client has one, so every hook shares its
 * connections. Pass `typeof app` for the app's types.
 */
export function usePresenceClient<App = BetterApp>() {
  return createPresenceClient(useBetterApps<BetterAppsClient<App>>())
}

/** Keeps this page in a record's room while the component is shown. */
function useRecord<Types extends RecordTypes>({ subjectType, subjectId }: Subject): PresenceRecord<Types> {
  const record = usePresenceClient().record({ subjectType, subjectId })
  useEffect(() => record.open(), [record])
  return record as unknown as PresenceRecord<Types>
}

/** What `usePresence` returns. */
export interface PresenceResult<Types extends RecordTypes = RecordTypes> extends PresenceState<Types> {
  /** Replaces the top-level keys it's given in what this tab shares, and keeps the rest. */
  update(changes: Partial<Types["metadata"]>): void
}

/**
 * Who else has a record open, and what the app shares about each of them. `metadata` is what this tab starts by sharing;
 * change it later with `update`. Pass the record type's own types, such as `AppPresenceTypes<typeof app>["invoice"]`.
 */
export function usePresence<Types extends RecordTypes = RecordTypes>(
  subject: Subject<Types["subjectType"]>,
  options: { metadata?: Types["metadata"] | undefined } = {}
): PresenceResult<Types> {
  const record = useRecord<Types>(subject)
  const { metadata } = options
  const starting = useRef(metadata)
  // Before the effect below, so another record starts with the values given for it.
  useEffect(() => {
    starting.current = metadata
  })
  useEffect(() => {
    if (starting.current) {
      record.start(starting.current)
    }
  }, [record])
  const state = useStore(record.store)
  return useMemo(() => ({ ...state, update: record.update }), [state, record])
}

/** Someone's cursor on this page. `createGlide` moves it smoothly from one position to the next. */
export interface Cursor<Types extends RecordTypes = RecordTypes> extends GlideStop {
  person: Person<Types["sharedMetadata"]>
  /** Pixels from the left edge of the element that holds the record. */
  x: number
  /** Pixels from its top edge. */
  y: number
}

/** The people a list of shared places belongs to, with each place. */
function useShared<Types extends RecordTypes, Spot extends Place>(
  record: PresenceRecord<Types>,
  places: Store<readonly { personId: string; place: Spot }[]>
) {
  const others = useStore(record.store, (state) => state.others)
  const shared = useStore(places)
  return useMemo(() => {
    const people = new Map(others.map((person) => [person.id, person]))
    return shared.flatMap(({ personId, place }) => {
      const person = people.get(personId)
      return person ? [{ person, place }] : []
    })
  }, [others, shared])
}

/**
 * Finds shared places on this page, and again whenever they or the page move. `find` returns `null` for one this page
 * doesn't have. The list stays the same while nothing in it does.
 */
function useFound<Shared, Found>(
  shared: readonly Shared[],
  ref: RefObject<Element | null>,
  find: (shared: Shared, root: Element) => Found | null
): readonly Found[] {
  const [found, setFound] = useState<readonly Found[]>([])
  const measure = useCallback(() => {
    const root = ref.current
    const next = root ? shared.flatMap((each) => find(each, root) ?? []) : []
    setFound((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next))
  }, [shared, ref, find])
  const isWatching = shared.length > 0
  const root = useElement(ref, isWatching)
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
    measure()
  }, [measure, root])
  useEffect(() => (isWatching && root ? onLayoutChange(root, () => latest.current()) : undefined), [isWatching, root])
  return found
}

const placeOf = (kind: string, value: object): Place => ({ kind, value: value as JsonObject })

function findCursor<Types extends RecordTypes>(
  { person, place }: { person: Person<Types["sharedMetadata"]>; place: CursorPlace },
  root: Element
): Cursor<Types> | null {
  const spot = resolveAnchor({ anchorKind: place.kind, anchor: place.value, anchorVersion: null }, root)
  return spot && spot.status !== "detached" ? { person, x: spot.x, y: spot.y, at: place.at, since: place.since } : null
}

/**
 * Other people's cursors on a record, and shares this person's. `ref` is the element that holds the record: only
 * movement inside it is shared, and `x` and `y` are pixels from its top left corner. Draw each with `createGlide`, so it
 * moves smoothly. Cursors drawn inside `ref` need `pointer-events: none`. The app turns cursors on with `sends`.
 */
export function useCursors<Types extends RecordTypes = RecordTypes>(
  subject: Subject<Types["subjectType"]>,
  ref: RefObject<Element | null>
): readonly Cursor<Types>[] {
  const record = useRecord<Types>(subject)
  const isOn = useStore(record.store, (state) => state.sends?.cursors === true)
  const root = useElement(ref, isOn)
  useEffect(() => {
    if (!isOn || !root) {
      return undefined
    }
    const move = (event: Event) => {
      const { target, clientX, clientY, pointerType, timeStamp } = event as PointerEvent
      // A finger is only somewhere while it touches, so it has no cursor to follow.
      if (pointerType === "touch" || !(target instanceof Element)) {
        return
      }
      record.shareCursor(
        () => (root.contains(target) ? placeOf("element", elementAnchorFor(target, root, { clientX, clientY })) : null),
        timeStamp
      )
    }
    const leave = () => record.shareCursor(null)
    root.addEventListener("pointermove", move)
    root.addEventListener("pointerleave", leave)
    return () => {
      root.removeEventListener("pointermove", move)
      root.removeEventListener("pointerleave", leave)
      leave()
    }
  }, [record, root, isOn])
  return useFound(useShared(record, record.cursors), ref, findCursor<Types>)
}

/** One line of selected words, in pixels from the top left corner of the element that holds the record. */
export interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
}

/** The words someone has selected. */
export interface TextSelection<Types extends RecordTypes = RecordTypes> {
  person: Person<Types["sharedMetadata"]>
  text: string
  /** The lines they're on, for drawing a highlight. */
  rects: SelectionRect[]
  /** Where they are on the record, as comments' `createThread` takes it. */
  anchor: Place
}

function findSelection<Types extends RecordTypes>(
  { person, place }: { person: Person<Types["sharedMetadata"]>; place: Place },
  root: Element
): TextSelection<Types> | null {
  const words = place.kind === "text" ? resolveText(place.value, root) : null
  return words && { person, text: words.text, rects: words.rects, anchor: place }
}

/**
 * The words other people have selected on a record, and shares this person's. `ref` is the element that holds the record.
 * Each page reads the words from its own copy, and leaves out a selection whose words it doesn't have. Text in inputs
 * and editors is never shared. The app turns selections on with `sends`.
 */
export function useTextSelections<Types extends RecordTypes = RecordTypes>(
  subject: Subject<Types["subjectType"]>,
  ref: RefObject<Element | null>
): readonly TextSelection<Types>[] {
  const record = useRecord<Types>(subject)
  const isOn = useStore(record.store, (state) => state.sends?.textSelections === true)
  const root = useElement(ref, isOn)
  useEffect(() => {
    if (!isOn || !root) {
      return undefined
    }
    const page = root.ownerDocument
    const read = () => {
      const selection = page.getSelection()
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
      const anchor = range && textAnchorFor(range, root)
      return anchor && placeOf("text", anchor)
    }
    const share = () => record.shareSelection(read)
    share()
    page.addEventListener("selectionchange", share)
    return () => {
      page.removeEventListener("selectionchange", share)
      record.shareSelection(null)
    }
  }, [record, root, isOn])
  return useFound(useShared(record, record.selections), ref, findSelection<Types>)
}

/** What `useTyping` returns. */
export interface TypingResult<Types extends RecordTypes = RecordTypes> {
  /** The other people typing there. */
  people: readonly Person<Types["sharedMetadata"]>[]
  /** Pass it to the field's `onInput`. What's typed is never sent. */
  onInput(): void
  /** Says this person stopped, such as once they send what they wrote. */
  stop(): void
}

/**
 * Who else is typing in one place on a record, such as a comment thread, or on the record as a whole. Everyone in the
 * room gets `where`, so it shouldn't name something only some of them may know about. The app turns typing on with
 * `sends`.
 */
export function useTyping<Types extends RecordTypes = RecordTypes>(
  subject: Subject<Types["subjectType"]>,
  where = ""
): TypingResult<Types> {
  const record = useRecord<Types>(subject)
  const others = useStore(record.store, (state) => state.others)
  const typing = useStore(record.typing)
  const place = typingPlace(where)
  const people = useMemo(() => {
    const there = new Set(typing.filter((each) => each.where === place).map(({ personId }) => personId))
    return others.filter(({ id }) => there.has(id))
  }, [others, typing, place])
  const onInput = useCallback(() => record.type(where), [record, where])
  const stop = useCallback(() => record.stopTyping(where), [record, where])
  return { people, onInput, stop }
}
