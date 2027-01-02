import { openBooking, showBooking, type ShownBooking } from "./access"
import type { Config } from "./config"
import { engineOf, findIn, type Context } from "./engine"
import type { Parsed } from "./inputs"
import { bookingModel, type BookingRow } from "./schema"

export async function getBooking(config: Config, context: Context, input: Parsed<"getBooking">): Promise<ShownBooking> {
  const engine = engineOf(config, context)
  return showBooking(engine, await openBooking(engine, input))
}

/** The keys for the links in an app's emails, under each booking's id. One that isn't there is left out. */
export async function getBookingKeys(
  _config: Config,
  { db }: Context,
  { bookingIds }: Parsed<"getBookingKeys">
): Promise<{ keys: Record<string, string> }> {
  const bookings = await findIn<BookingRow>(db, bookingModel, "id", bookingIds)
  return { keys: Object.fromEntries(bookings.map(({ id, key }) => [id, key])) }
}
