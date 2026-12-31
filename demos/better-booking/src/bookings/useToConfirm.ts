import { useBookings } from "../lib/scheduling"

/** How many requests wait for an answer, such as "3", or an empty text for none. */
export function useToConfirm(): string {
  const { bookings, hasMore } = useBookings({ status: "pending", limit: 100 })
  if (hasMore) {
    return "100+"
  }
  return bookings.length ? String(bookings.length) : ""
}
