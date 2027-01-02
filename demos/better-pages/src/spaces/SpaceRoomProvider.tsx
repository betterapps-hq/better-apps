import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react"
import type { SpaceRoomTypes } from "../appTypes"
import { InkContext } from "../people/InkContext"
import { inkAt } from "../people/inks"
import { isMember } from "../people/person"
import { usePeople } from "../people/useRoom"
import { spaceActivity } from "../roomRules"
import { spaceSubject } from "../subjects"
import { SpaceRoomContext } from "./SpaceRoomContext"
import { useFollowChanges } from "./useFollowChanges"
import { useLeaveWhenRefused } from "./useLeaveWhenRefused"
import { useSpace } from "./useSpace"

interface SpaceRoomProviderProps {
  children: ReactNode
}

type Shared = SpaceRoomTypes["metadata"]

const atFirst: Shared = { pageId: null, caret: null, writer: null, revision: 0 }

/** Keeps the viewer in the space's room, and gives the screens in it everyone else who's there and their colors. */
export function SpaceRoomProvider({ children }: SpaceRoomProviderProps) {
  const { id, people } = useSpace()
  const { others, update, connection } = usePeople(spaceSubject(id), spaceActivity, atFirst)
  const shared = useRef(atFirst)
  const memberIds = useMemo(() => people.map((person) => person.id), [people])
  const inks = useMemo(() => new Map(memberIds.map((userId, place) => [userId, inkAt(place)])), [memberIds])
  const members = useMemo(() => others.filter(isMember), [others])
  useFollowChanges(members, memberIds)
  useLeaveWhenRefused(connection)

  // A page that's opened directly shares that it's open before the room starts, so it's shared again after.
  useEffect(() => update(shared.current), [update])

  // The same function for as long as the room's the same, since pages share where someone is from an effect.
  const share = useCallback(
    (changes: Partial<Shared>) => {
      shared.current = { ...shared.current, ...changes }
      update(changes)
    },
    [update]
  )
  const room = useMemo(
    () => ({ others: members, share, announce: () => share({ revision: shared.current.revision + 1 }) }),
    [members, share]
  )
  return (
    <SpaceRoomContext value={room}>
      <InkContext value={inks}>{children}</InkContext>
    </SpaceRoomContext>
  )
}
