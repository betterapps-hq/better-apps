// The links guests open and change their bookings with, on any device. Whoever has one can do the same.
import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { everyPage } from "./everyPage"
import type { BookingApp } from "./records"

export function createGuestLinks(readApp: () => Promise<BookingApp>) {
  const targetOf = (bookingId: string) => ({ subjectType: schedulingSubjectTypes.booking, subjectId: bookingId })

  async function findOpen(bookingId: string) {
    const { shortLinks } = (await readApp()).api
    const pages = await everyPage((cursor) => shortLinks.list({ ...targetOf(bookingId), limit: 50, cursor }))
    return pages.flatMap(({ links }) => links).filter((link) => link.grantsView && link.enabled)
  }

  return {
    /** A booking's link. Every email has the same one. */
    async get(bookingId: string): Promise<string | null> {
      const made = (await findOpen(bookingId)).find(({ shortUrl }) => shortUrl)
      if (made) {
        return made.shortUrl
      }
      const { shortLinks } = (await readApp()).api
      return (await shortLinks.create({ target: targetOf(bookingId), grantsView: true })).link.shortUrl
    },
    /** Turns off the links that a booking has, so its next email gets a new one. */
    async close(bookingId: string): Promise<void> {
      const { shortLinks } = (await readApp()).api
      for (const { id: linkId } of await findOpen(bookingId)) {
        await shortLinks.update({ linkId, enabled: false })
      }
    }
  }
}
