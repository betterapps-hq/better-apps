import { defineConfig } from "void/config"

export default defineConfig({
  // Void's local email inbox takes emails through the static files' binding.
  cloudflare: { name: "better-booking-demo", assets: { binding: "ASSETS" } },
  // Who guests' emails come from. On your machine they stay in Void's local inbox, so any address does. To deploy, set
  // one on a domain in your Cloudflare account.
  email: { from: process.env.BOOKING_EMAIL_FROM ?? "Better Booking <bookings@betterbooking.example>" }
})
