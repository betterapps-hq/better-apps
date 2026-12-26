import { SchedulingError } from "@better-apps/scheduling"
import { notFound } from "@tanstack/react-router"

/**
 * Whether scheduling says that something isn't there, or that whoever asks can't see it. It tells a visitor that signing
 * in could help, but accounts here are for hosts, so for a guest there's nothing there.
 */
export const isHidden = (error: unknown): boolean =>
  error instanceof SchedulingError && (error.code === "NOT_FOUND" || error.code === "UNAUTHENTICATED")

/** Shows the "not found" page for something that isn't there, or that the person asking can't see. */
export async function orNotFound<Found>(found: Promise<Found>): Promise<Found> {
  try {
    return await found
  } catch (error) {
    throw isHidden(error) ? notFound() : error
  }
}
