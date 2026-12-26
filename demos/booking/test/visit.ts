// The studio that the open page is on, and who's looking at it. The stand-ins in `pageSetup.ts` read it.
import type { openEmptyStudio, UserId } from "./studio"

interface Visit {
  studio: ReturnType<typeof openEmptyStudio>
  /** Who's signed in, or `null` for a visitor. */
  who: UserId | null
}

let visit: Visit | undefined

export function startVisit(next: Visit): void {
  visit = next
}

export function currentVisit(): Visit {
  if (!visit) {
    throw new Error("Open a page first, with openPage().")
  }
  return visit
}
