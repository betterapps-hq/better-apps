import { BetterAppsClientError } from "better-apps/client"

/**
 * Why something wasn't saved, for whoever tried. It's the feature's own message, except about a room: that was free on
 * the page, and scheduling can't know that it's called a room here.
 */
export const refusalWords = (error: Error): string =>
  error instanceof BetterAppsClientError && error.issues?.some(({ reason }) => reason)
    ? "A room you picked isn’t free anymore, so nothing was saved."
    : error.message
