// The studio that the open page is on, and who's looking at it. The stand-ins in `pageSetup.ts` read it.
import type { openEmptyStudio, UserId } from "./studio"

interface Visit {
  studio: ReturnType<typeof openEmptyStudio>
  /** Who's signed in, or `null` for a visitor. */
  who: UserId | null
  /** Whether the site offers its sample accounts. */
  isDemo: boolean
  /** Answers a request in the site's place, such as while it's down. */
  answerFirst?: ((request: Request) => Response | undefined) | undefined
  /** What was asked of the accounts, such as `["/sign-in/email", { email, password }]`. */
  accountCalls: [path: string, body: Record<string, unknown>][]
  /** The addresses the page left for, with a full load. */
  wentTo: string[]
}

let visit: Visit | undefined

export function startVisit(next: Pick<Visit, "studio" | "who"> & Partial<Visit>): void {
  visit = { isDemo: false, accountCalls: [], wentTo: [], ...next }
}

export function currentVisit(): Visit {
  if (!visit) {
    throw new Error("Open a page first, with openPage().")
  }
  return visit
}

/** Refuses what a page asks for, or some of it. Gives back what makes the site work again. */
export function refuse(message: string, isRefused: (request: Request) => boolean = () => true): () => void {
  const open = currentVisit()
  open.answerFirst = (request) =>
    // The accounts and the features each say it their own way.
    isRefused(request) ? Response.json({ message, error: { code: "INTERNAL", message } }, { status: 500 }) : undefined
  return () => {
    open.answerFirst = undefined
  }
}
