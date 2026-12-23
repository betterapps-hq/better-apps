import { defineEnv, string } from "void/env"

export default defineEnv({
  /** The same in both apps, with at least 32 characters. */
  PRESENCE_SECRET: string()
})
