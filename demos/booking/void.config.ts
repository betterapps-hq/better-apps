import { defineConfig } from "void/config"

const { VITE_BOOKING_URL: url, BOOKING_ZONE: zone, BOOKING_CNAME_TARGET: target, BOOKING_SUBDOMAIN_ZONE } = process.env

/** What a deployed app answers: its own address, free ones, what custom domains point at, and custom domains. */
const hosts =
  url && zone
    ? [
        new URL(url).hostname,
        ...(BOOKING_SUBDOMAIN_ZONE ? [`*.${BOOKING_SUBDOMAIN_ZONE}`] : []),
        target ?? `customers.${zone}`,
        "*"
      ]
    : []

export default defineConfig({
  cloudflare: {
    name: "better-booking-demo",
    // Void's local email inbox takes emails through the static files' binding.
    assets: { binding: "ASSETS" },
    ...(hosts.length ? { routes: hosts.map((host) => ({ pattern: `${host}/*`, zone_name: zone })) } : {})
  },
  // Who guests' emails come from. On your machine they stay in Void's local inbox, so any address does. To deploy, set
  // one on a domain in your Cloudflare account.
  email: { from: process.env.BOOKING_EMAIL_FROM ?? "Better Booking <bookings@betterbooking.example>" }
})
