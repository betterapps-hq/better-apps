/** What's picked when something isn't in one of the rooms. */
export const elsewhere = "elsewhere"

interface Placed {
  resourceIds: readonly string[]
}

/** What a form starts from: the room that something has, `elsewhere`, or nothing yet for something new. */
export const placeOf = (record: Placed | null) => (record ? (record.resourceIds[0] ?? elsewhere) : "")

export const isRoom = (picked: string) => picked !== "" && picked !== elsewhere

/**
 * Whether the booking page shows where something is, once another place is picked. A room is a place to come to, while
 * anything else may be a link that's only for those who booked.
 */
export const isPublicIn = (picked: string, previous: string, isPublic: boolean) =>
  isRoom(picked) && isRoom(previous) ? isPublic : isRoom(picked)

/** What scheduling keeps of a choice: a room, or else where it is in words. */
export const placeSettings = (picked: string, location: string) =>
  isRoom(picked)
    ? // The room's building says where it is, so a building that moves never leaves an old address behind.
      { resourceIds: [picked], location: null }
    : { resourceIds: [], location: location || null }
