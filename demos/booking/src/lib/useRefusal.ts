import { useEffect } from "react"
import { alerts } from "../ui"

/** Shows why a change was refused in an alert over the page, until the next one. */
export function useRefusal(error: Error | null): void {
  useEffect(() => {
    if (!error) {
      return undefined
    }
    alerts.error({ id: "change", title: error.message })
    return () => alerts.dismiss("change")
  }, [error])
}
