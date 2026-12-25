import { boolean, defineEnv, string, url } from "void/env"

export default defineEnv({
  /** Where the app answers. Pages read it too, to tell the app from booking pages on an organization's own domain. */
  VITE_BOOKING_URL: url().default("http://booking.localhost:4192"),
  /** At least 32 characters each. Development has its own when they're left out. */
  BETTER_AUTH_SECRET: string().optional(),
  ATTACHMENTS_SECRET: string().optional(),
  /** Fills an empty database with the sample studio, and offers its accounts on the sign-in page. Development always does. */
  BOOKING_DEMO: boolean().default(false),
  /** Stops the scheduling stand-in's clock, such as at `2027-01-12T14:50Z`, to compare pages with the design. */
  BOOKING_NOW: string().optional(),
  /** Serves organizations' own domains with Cloudflare for SaaS. Without them, domains are only pretend. */
  CLOUDFLARE_API_TOKEN: string().optional(),
  CLOUDFLARE_ZONE_ID: string().optional(),
  /** The app's zone on Cloudflare, such as `betterbooking.example`, and the CNAME target for custom domains. */
  BOOKING_ZONE: string().optional(),
  BOOKING_CNAME_TARGET: string().optional(),
  /** What free addresses end in, such as `betterbooking.example`. It needs a certificate for every name under it. */
  BOOKING_SUBDOMAIN_ZONE: string().optional()
})
