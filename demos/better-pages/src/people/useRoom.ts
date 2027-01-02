import {
  createCollaborationClient,
  type Connection,
  type FieldsOf,
  type RecordHandle,
  type RoomState
} from "@better-apps/collaboration/client"
import { useCollaboration } from "@better-apps/collaboration/react"
import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useCallback, useEffect, useRef } from "react"
import type { z } from "zod"
import type { App } from "../appTypes"
import { pageActivity, roomRules, spaceActivity } from "../roomRules"
import { watchActivity } from "./activity"
import type { Someone } from "./person"

type Client = BetterAppsClient<App>
export function createRooms(client: Client): ReturnType<typeof createCollaborationClient<typeof roomRules>> {
  return createCollaborationClient({
    subjects: roomRules,
    connect: async (input) => client.collaboration.connect(input)
  })
}
// Each router owns its client. A document and its participants share the same record.
const clients = new WeakMap<Client, ReturnType<typeof createRooms>>()
export function useRoom<K extends keyof typeof roomRules>(ref: {
  subjectType: K
  subjectId: string
}): RecordHandle<FieldsOf<(typeof roomRules)[K]>> {
  const client = useBetterApps<Client>()
  let rooms = clients.get(client)
  if (!rooms) {
    rooms = createRooms(client)
    clients.set(client, rooms)
  }
  return rooms.record(ref)
}

type Metadata = z.infer<typeof pageActivity> | z.infer<typeof spaceActivity>
export type Member<M extends Metadata> = Someone & { metadata: M | null }
export type PagePeople = { connection: Connection; others: Member<z.infer<typeof pageActivity>>[] }
export function members<M extends Metadata>(state: RoomState, schema: z.ZodType<M>) {
  const people: Member<M>[] = []
  for (const person of state.others) {
    const parsed = schema.safeParse(person.state.metadata)
    people.push({
      id: person.person,
      userId: person.person,
      type: "user",
      name: person.name,
      status: person.state.away ? "away" : "present",
      metadata: parsed.success ? parsed.data : null
    })
  }
  return people
}

export function usePeople<M extends Metadata>(
  ref: { subjectType: keyof typeof roomRules; subjectId: string },
  schema: z.ZodType<M>,
  initial: M
) {
  const room = useRoom(ref)
  const state = useCollaboration(room)
  const mine = useRef(initial)
  const update = useCallback(
    (patch: Partial<M>) => {
      mine.current = schema.parse({ ...mine.current, ...patch })
      if (room.snapshot().canPublish) {
        room.update({ metadata: mine.current })
      }
    },
    [room, schema]
  )
  useEffect(() => {
    if (!state.canPublish) {
      return
    }
    return watchActivity(document, (away) => room.update({ metadata: mine.current, away }))
  }, [room, state.canPublish])
  const others = members(state, schema)
  const typing = others.filter((person) => state.others.some((p) => p.person === person.id && p.state.typing))
  return {
    connection: state.connection,
    others,
    typing,
    update,
    onInput: () => {
      if (room.snapshot().canPublish) {
        room.update({ typing: true })
      }
    }
  }
}
export const usePagePeople = (pageId: string) =>
  usePeople({ subjectType: "page", subjectId: pageId }, pageActivity, {
    caret: null,
    isPointing: false,
    writer: null,
    said: 0
  })
