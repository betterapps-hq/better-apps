import { boolean, defineEnv, string, url } from "void/env"

export default defineEnv({
  /** Where the app answers. Links people share start with it. */
  VITE_PAGES_URL: url().default("http://127.0.0.1:4200"),
  /** At least 32 characters each. Development has its own when they're left out. */
  BETTER_AUTH_SECRET: string().optional(),
  ATTACHMENTS_SECRET: string().optional(),
  /** Fills an empty database with the sample space, and offers its accounts on the sign-in page. Development always does. */
  PAGES_DEMO: boolean().default(false),
  /** The rooms app's address. Without it, rooms run in this app. */
  PRESENCE_ROOMS_URL: url().optional(),
  /** The same in both apps, with at least 32 characters. */
  PRESENCE_SECRET: string().optional()
})
