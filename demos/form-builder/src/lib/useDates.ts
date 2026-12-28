import { useLoaderData } from "@tanstack/react-router"
import { datesIn } from "./dates"

/** Writes dates in the time zone of whoever is looking. */
export function useDates() {
  return datesIn(useLoaderData({ from: "__root__" }).timeZone)
}
