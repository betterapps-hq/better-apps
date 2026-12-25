import { SchedulingError } from "@better-apps/scheduling"
import { notFound } from "@tanstack/react-router"

/** Shows the "not found" page for something that isn't there, or that the person asking can't see. */
export async function orNotFound<Found>(found: Promise<Found>): Promise<Found> {
  try {
    return await found
  } catch (error) {
    if (error instanceof SchedulingError && error.code === "NOT_FOUND") {
      throw notFound()
    }
    throw error
  }
}
