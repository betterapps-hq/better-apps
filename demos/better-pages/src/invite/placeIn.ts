import type { Someone } from "../people/person"
import { isWriting } from "../people/person"
import type { Member } from "../spaces/members.server"

type Here = Pick<Someone, "status" | "metadata"> & { metadata: { pageId: string | null } | null }

/** Where someone in the space is right now, such as "In Running order", or who they are when they're not here. */
export function placeIn(person: Member, here: Here | undefined, titleOf: (pageId: string) => string): string {
  const pageId = here?.metadata?.pageId
  const place = here && (pageId ? `${isWriting(here) ? "Writing in" : "In"} ${titleOf(pageId)}` : "Here now")
  if (person.isGuest) {
    return place ? `Guest, ${place.charAt(0).toLowerCase()}${place.slice(1)}` : "Guest"
  }
  return place ?? person.email ?? "Not here now"
}
