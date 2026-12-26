import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { organization } from "@schema"
import { db, eq } from "void/db"
import { sendEmail } from "void/email"
import { firstName } from "../lib/words"
import type { SendGuestEmail } from "./guestEmails"

/** The link a guest opens and changes their booking with, on any device. Whoever has it can do the same. */
export async function guestLink(bookingId: string): Promise<string | null> {
  const { shortLinks } = (await import("./app.server")).app.api
  const target = { subjectType: schedulingSubjectTypes.booking, subjectId: bookingId }
  const { links } = await shortLinks.list(target)
  const made = links.find((link) => link.grantsView && link.enabled && link.shortUrl)
  return made?.shortUrl ?? (await shortLinks.create({ target, grantsView: true })).link.shortUrl
}

/**
 * Sends a guest an email with the link to their booking. On your machine, Void keeps it in its local inbox. A booking
 * counts whether or not its email goes out, so a failure is only logged.
 */
export const sendGuestEmail: SendGuestEmail = async ({ bookingId, orgId, to, subject, lines }) => {
  const [found] = await db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId))
  const text = [
    `Hi ${firstName(to.name)},`,
    ...lines,
    `See or change your booking: ${await guestLink(bookingId)}`,
    found?.name ?? "Better Booking"
  ].join("\n\n")
  const result = await sendEmail({ to, subject, text })
  if (!result.ok) {
    console.warn("An email to a guest didn’t go out", "error" in result ? result.error.code : result.deliveries)
  }
}
