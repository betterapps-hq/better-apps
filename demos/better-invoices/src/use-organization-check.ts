import { useEffect } from "react"
import { getViewer } from "./viewer.functions"

/**
 * Loads the page again when someone comes back to it after switching to another organization in another tab, since what
 * it shows is the last organization's.
 */
export function useOrganizationCheck(organizationId: string | undefined): void {
  useEffect(() => {
    async function check() {
      const viewer = await getViewer().catch(() => null)
      if (viewer && viewer.organization?.id !== organizationId) {
        window.location.reload()
      }
    }
    const handleFocus = () => void check()
    window.addEventListener("focus", handleFocus)
    return () => window.removeEventListener("focus", handleFocus)
  }, [organizationId])
}
