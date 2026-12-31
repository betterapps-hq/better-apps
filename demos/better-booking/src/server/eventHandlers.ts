import type { HostnameProvider, LocalHostnames } from "@better-apps/domains"
import { guestEmails, type CloseGuestLinks, type SendGuestEmail } from "./guestEmails"
import { localDns, type ReadDomains } from "./localDns"
import type { ReadRooms } from "./locations"

export interface EventHandlerOptions {
  sendEmail: SendGuestEmail
  /** Turns off the links guests got to a booking. */
  closeLinks: CloseGuestLinks
  /** Where rooms are, for emails about what's in them. */
  readRooms: ReadRooms
  /** Serves organizations' own domains. */
  hostnames: HostnameProvider | LocalHostnames
  /** What the local DNS gets its records from. */
  readDomains: ReadDomains
}

/** What the app does when something happens in its features. */
export function createEventHandlers(options: EventHandlerOptions) {
  const { sendEmail, closeLinks, readRooms, hostnames, readDomains } = options
  return {
    scheduling: guestEmails({ send: sendEmail, closeLinks, readRooms }),
    domains: "dns" in hostnames ? localDns(hostnames, readDomains) : undefined
  }
}
