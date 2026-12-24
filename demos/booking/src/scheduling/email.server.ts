import { organization } from "@schema"
import { db, eq } from "void/db"
import { sendEmail } from "void/email"
import { firstName } from "../lib/words"
import { subjectTypes } from "./feature"
import { findRecord } from "./store.server"
import type { Booking } from "./types"

/** What an email to a guest says. */
export interface GuestEmail {
  subject: string
  /** Under the greeting, one paragraph each. */
  lines: string[]
}

/** The link a guest opens and changes their booking with, on any device. Whoever has it can do the same. */
export async function guestLink(bookingId: string): Promise<string | null> {
  const { app } = await import("../server/app.server")
  const target = { subjectType: subjectTypes.booking, subjectId: bookingId }
  const { links } = await app.api.shortLinks.list(target)
  const made = links.find((link) => link.grantsView && link.enabled && link.shortUrl)
  return made?.shortUrl ?? (await app.api.shortLinks.create({ target, grantsView: true })).shortUrl
}

/**
 * Emails a guest about their booking, with the link to it. On your machine, Void keeps the email in its local inbox. A
 * booking counts whether or not its email goes out, so a failure is only logged.
 */
export async function emailGuest(orgId: string, booking: Booking, { subject, lines }: GuestEmail): Promise<void> {
  const [studio] = await db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId))
  const link = (await findRecord(booking.id)) ? await guestLink(booking.id) : null
  const text = [
    `Hi ${firstName(booking.name)},`,
    ...lines,
    ...(link ? [`See or change your booking: ${link}`] : []),
    studio?.name ?? "Better Booking"
  ].join("\n\n")
  const result = await sendEmail({ to: { email: booking.email, name: booking.name }, subject, text })
  if (!result.ok) {
    console.warn("An email to a guest didn’t go out", "error" in result ? result.error.code : result.deliveries)
  }
}
