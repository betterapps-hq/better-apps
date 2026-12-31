import { useEffect } from "react"
import { alerts } from "../ui"
import { refusalWords } from "./refusalWords"

/** Shows why a change was refused in an alert over the page, until the next one. */
export function useRefusal(error: Error | null): void {
  useEffect(() => {
    if (!error) {
      return undefined
    }
    alerts.error({ id: "change", title: refusalWords(error) })
    return () => alerts.dismiss("change")
  }, [error])
}
