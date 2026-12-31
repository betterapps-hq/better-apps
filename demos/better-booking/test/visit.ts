// The studio that the open page is on, and who's looking at it. The modules in `standIns` read it.
import type { openEmptyStudio, UserId } from "./studio"

export interface Visit {
  studio: ReturnType<typeof openEmptyStudio>
  /** Who's signed in, or `null` for a visitor. */
  who: UserId | null
  /** Whether the site offers its sample accounts. */
  isDemo: boolean
  /** Answers a request in the site's place, such as while it's down. */
  answerFirst?: ((request: Request) => Response | undefined | Promise<Response | undefined>) | undefined
  /** What was asked of the accounts, such as `["/sign-in/email", { email, password }]`. */
  accountCalls: [path: string, body: Record<string, unknown>][]
  /** The addresses the page left for, with a full load. */
  wentTo: string[]
}

let visit: Visit | undefined
const listeners: ((visit: Visit) => void)[] = []

/** Hears of each page that's opened. */
export const onVisit = (listener: (visit: Visit) => void) => void listeners.push(listener)

export function startVisit(next: Pick<Visit, "studio" | "who"> & Partial<Visit>): void {
  const started: Visit = { isDemo: false, accountCalls: [], wentTo: [], ...next }
  visit = started
  listeners.forEach((listener) => listener(started))
}

export function currentVisit(): Visit {
  if (!visit) {
    throw new Error("Open a page first, with openPage().")
  }
  return visit
}

/** Refuses what a page asks for, or some of it. */
export const refusal =
  (message: string, isRefused: (request: Request) => boolean = () => true) =>
  (request: Request): Response | undefined =>
    // The accounts and the features each say it their own way.
    isRefused(request) ? Response.json({ message, error: { code: "INTERNAL", message } }, { status: 500 }) : undefined

/** Refuses what the open page asks for from here on, until `allow()`. */
export function refuse(...args: Parameters<typeof refusal>): void {
  currentVisit().answerFirst = refusal(...args)
}

/** Makes the site work again. */
export function allow(): void {
  currentVisit().answerFirst = undefined
}
