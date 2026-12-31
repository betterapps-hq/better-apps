import { useState } from "react"
import { authClient } from "./auth-client"
import { alerts } from "./ui"

/** Switches to another of the signed-in person's organizations, and opens its invoices. */
export function useSwitchOrganization() {
  const [isSwitching, setSwitching] = useState(false)

  async function switchTo(organizationId: string) {
    if (isSwitching) {
      return
    }
    setSwitching(true)
    try {
      await authClient.organization.setActive({ organizationId })
    } catch (error) {
      alerts.error({
        id: "organization",
        title: "Switching organizations failed",
        body: error instanceof Error ? error.message : "Try again in a moment."
      })
      setSwitching(false)
      return
    }
    // A full load, so nothing loaded for the other organization stays in the browser.
    window.location.assign("/invoices")
  }

  return { isSwitching, switchTo }
}
