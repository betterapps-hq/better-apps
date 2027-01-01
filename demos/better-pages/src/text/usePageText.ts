import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useEffect, useEffectEvent, useState } from "react"
import { Doc } from "yjs"
import type { App } from "../appTypes"
import { connectText, type TextStatus } from "./textConnection"
import { createTextLink } from "./textLink"

export interface PageText {
  /** This tab's copy of the page. */
  doc: Doc
  status: TextStatus
  /** Whether the viewer may change it. The room takes nothing from anyone else. */
  canWrite: boolean
}

/**
 * A page's text in this tab, kept in step with everyone else's. `onSaved` runs when the page's room has what the viewer
 * wrote, which can be after they left the page.
 */
export function usePageText(pageId: string, onSaved?: () => void): PageText {
  const client = useBetterApps<BetterAppsClient<App>>()
  const [doc] = useState(() => new Doc())
  const [status, setStatus] = useState<TextStatus>("opening")
  const [canWrite, setCanWrite] = useState(false)
  const saved = useEffectEvent(() => onSaved?.())

  useEffect(
    () =>
      connectText({
        doc,
        open: async (signal) => {
          const opened = await client.texts.open({ pageId }, { signal })
          setCanWrite(opened.canWrite)
          return opened
        },
        createLink: (document, opened, events) => createTextLink(document, opened, events, client.texts.sync),
        onStatus: setStatus,
        onSaved: () => saved()
      }),
    [client, doc, pageId]
  )

  return { doc, status, canWrite }
}
