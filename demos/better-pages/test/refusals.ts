import { BetterAppsClientError } from "better-apps/client"

/** Why the site refused a call, such as `FORBIDDEN`, or `null` when it did what was asked. */
export async function refusalOf(call: Promise<unknown>): Promise<string | null> {
  try {
    await call
    return null
  } catch (error) {
    if (error instanceof BetterAppsClientError) {
      return error.code
    }
    throw error
  }
}
