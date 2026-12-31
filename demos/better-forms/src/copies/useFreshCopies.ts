import { useEffect, useRef } from "react"
import { useFreshData } from "../lib/useFreshData"
import { useWebhooksClient } from "./webhooks"

/** Loads a page's data and its copies again once something changed, so both show it by themselves. */
export function useFreshCopies(pulse: string, formId: string): void {
  const webhooks = useWebhooksClient()
  const last = useRef(pulse)
  useFreshData(pulse, formId)
  useEffect(() => {
    if (last.current !== pulse) {
      last.current = pulse
      webhooks.refresh()
    }
  }, [webhooks, pulse])
}
