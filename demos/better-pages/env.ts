import { boolean, defineEnv, string, url } from "void/env"

export default defineEnv({
  /** Where the app answers. */
  VITE_PAGES_URL: url().default("https://pages.localhost"),
  /** At least 32 characters each. Development has its own when they're left out. */
  BETTER_AUTH_SECRET: string().optional(),
  ATTACHMENTS_SECRET: string().optional(),
  /** Fills an empty database with the sample space, and offers its accounts on the sign-in page. Development always does. */
  PAGES_DEMO: boolean().default(false)
})
