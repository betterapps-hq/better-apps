import type { ActionContext, EventContext } from "better-apps"
import type { WebhooksEvents } from "./events.js"

/** What a call works with. */
export type Context = ActionContext<unknown, WebhooksEvents>

/** What sending works with, in a call's first tries and in the scheduled job. */
export type Tools = Pick<EventContext<WebhooksEvents>, "db" | "emit" | "measure"> & {
  /** Hands an error to the app's `onError`, and goes on. */
  reportError: (error: unknown) => void
}

/** What running the app's code for something that came in works with, in a request, a call and the scheduled job. */
export type HandlingTools = Tools & Pick<EventContext<WebhooksEvents>, "waitUntil">
