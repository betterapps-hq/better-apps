import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useEffect, useState } from "react"
import { Doc } from "yjs"
import type { App } from "../better-apps.server"
import { connectText, type TextStatus } from "./text-connection"

/** This page's copy of a letter, kept in step with everyone else's. */
export function useLetterText(letterId: string): { doc: Doc; status: TextStatus } {
  const client = useBetterApps<BetterAppsClient<App>>()
  const [doc] = useState(() => new Doc())
  const [status, setStatus] = useState<TextStatus>("opening")

  useEffect(() => {
    const connection = connectText({
      doc,
      open: async (signal) => client.texts.open({ letterId }, { signal }),
      onStatus: setStatus
    })
    const askFirst = (event: BeforeUnloadEvent) => {
      if (connection.isBehind()) {
        event.preventDefault()
      }
    }
    window.addEventListener("beforeunload", askFirst)
    return () => {
      window.removeEventListener("beforeunload", askFirst)
      connection.stop()
    }
  }, [client, doc, letterId])

  return { doc, status }
}
