import { env } from "void/env"

/** Where the app answers. */
export const appUrl = new URL(env.VITE_PAGES_URL)
