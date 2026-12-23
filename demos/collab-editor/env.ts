import { defineEnv, string, url } from "void/env"

export default defineEnv({
  /** The rooms app's address. Without it, rooms run in this app. */
  PRESENCE_ROOMS_URL: url().optional(),
  /** The same in both apps, with at least 32 characters. */
  PRESENCE_SECRET: string().optional()
})
