import type { InputIssue } from "./errors.js"

/** An error an action call failed with. `code` is the server's, such as `NOT_FOUND`, so a UI can react to it. */
export class BetterAppsClientError extends Error {
  readonly code: string
  readonly status: number
  readonly issues: InputIssue[] | undefined

  constructor(
    code: string,
    message: string,
    options: { status: number; issues?: InputIssue[] | undefined; cause?: unknown }
  ) {
    super(message, { cause: options.cause })
    this.name = "BetterAppsClientError"
    this.code = code
    this.status = options.status
    this.issues = options.issues
  }
}

/** State that framework layers bind to: React through `useSyncExternalStore`, others through `subscribe`. */
export interface Store<State> {
  getSnapshot(): State
  /** Calls the listener after each change, and returns a function that stops it. */
  subscribe(listener: () => void): () => void
  /** Replaces the state, or derives it from the current one. Listeners run only when it changes. */
  setState(update: State | ((state: State) => State)): void
}

/** Creates a store. Treat its state as immutable: build a new value for each change. */
export function createStore<State>(initial: State): Store<State> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    setState(update) {
      const next = typeof update === "function" ? (update as (state: State) => State)(state) : update
      if (!Object.is(next, state)) {
        state = next
        // A copy, so a listener that subscribes another doesn't run it in this round.
        for (const listener of Array.from(listeners)) {
          listener()
        }
      }
    }
  }
}
