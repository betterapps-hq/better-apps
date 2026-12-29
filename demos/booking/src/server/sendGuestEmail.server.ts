import { organization } from "@schema"
import { db, eq } from "void/db"
import { sendEmail } from "void/email"
import { firstName } from "../lib/words"
import type { SendGuestEmail } from "./guestEmails"
import { createGuestLinks } from "./guestLinks"

export const guestLinks = createGuestLinks(async () => (await import("./app.server")).app)

/**
 * Sends a guest an email with the link to their booking. On your machine, Void keeps it in its local inbox. A booking
 * counts whether or not its email goes out, so a failure is only logged, without who it was for.
 */
export const sendGuestEmail: SendGuestEmail = async ({ bookingId, orgId, to, subject, lines }) => {
  const [found] = await db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId))
  const text = [
    `Hi ${firstName(to.name)},`,
    ...lines,
    `See or change your booking: ${await guestLinks.get(bookingId)}`,
    found?.name ?? "Better Booking"
  ].join("\n\n")
  const result = await sendEmail({ to, subject, text })
  if (!result.ok) {
    const codes =
      "error" in result
        ? [result.error.code]
        : result.deliveries.flatMap((delivery) => (delivery.ok ? [] : [delivery.error.code]))
    console.warn("An email to a guest didn’t go out", codes)
  }
}
