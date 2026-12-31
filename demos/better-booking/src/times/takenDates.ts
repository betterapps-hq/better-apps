import { BetterAppsClientError } from "better-apps/client"

/** The dates that kept a booking of several from going through. Scheduling names each one. */
export const takenDates = (error: Error | null): string[] =>
  error instanceof BetterAppsClientError && (error.code === "TAKEN" || error.code === "FULL")
    ? (error.issues ?? []).flatMap(({ path }) => (path?.[0] === undefined ? [] : String(path[0])))
    : []
