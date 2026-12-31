import { BetterAppsClientError } from "better-apps/client"
import { alerts } from "../ui"

/** Why the server refused something, in words for whoever tried. */
export const reasonOf = (error: unknown) =>
  error instanceof BetterAppsClientError ? error.message : "Check your connection and try again."

/** Runs a change to the comments. When it's refused, an alert says so. */
export async function reportRefusal(title: string, change: () => Promise<unknown>): Promise<boolean> {
  alerts.dismiss("comments")
  try {
    await change()
    return true
  } catch (error) {
    alerts.error({ id: "comments", title, body: reasonOf(error) })
    return false
  }
}
