import { env } from "void/env"

/** Where the app answers. Every other host is for short links, or an organization's own. */
export const appUrl = new URL(env.VITE_FORMS_URL)
