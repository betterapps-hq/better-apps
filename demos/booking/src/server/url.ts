import { env } from "void/env"

/** Where the app answers. Every other host is an organization's own. */
export const appUrl = new URL(env.VITE_BOOKING_URL)
