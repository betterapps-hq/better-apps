import { useLinks, type ShortLink } from "@better-apps/short-links/react"
import { useDocumentVisibility } from "@mantine/hooks"
import { useEffect } from "react"
import { shownAddress } from "../lib/addresses"
import { linkNotes, type LinkNotes } from "../links/linkNotes"
import { formType } from "../server/recordTypes"

/** A form's short link, as the team sees it. */
export interface FormLink {
  id: string
  code: string
  notes: LinkNotes
  /** What it opens with, for copying. */
  url: string
  /** Its address as people write it, such as `btap.app/s/library`. */
  address: string
  isOn: boolean
  opened: number
}

function toFormLink({ id, code, shortUrl, metadata, enabled, clicks }: ShortLink): FormLink[] {
  if (code === null || shortUrl === null) {
    return []
  }
  const notes = linkNotes.safeParse(metadata).data ?? { name: code }
  return [{ id, code, notes, url: shortUrl, address: shownAddress(shortUrl), isOn: enabled, opened: clicks }]
}

/** A form's short links, the first one it had on top. How often each was opened is read again when someone comes back. */
export function useFormLinks(formId: string) {
  const { links, cursor, state, error, loadMore, client } = useLinks<typeof formType>({
    subjectType: formType,
    subjectId: formId
  })
  const isVisible = useDocumentVisibility() === "visible"
  const hasMore = state === "ready" && cursor !== null

  useEffect(() => {
    if (isVisible) {
      client.load({ subjectType: formType, subjectId: formId }).catch(() => undefined)
    }
  }, [client, formId, isVisible])

  useEffect(() => {
    if (hasMore) {
      loadMore().catch(() => undefined)
    }
  }, [hasMore, cursor, loadMore])

  return {
    links: links.flatMap(toFormLink).toReversed(),
    /** Whether they've been read at least once. */
    isLoaded: links.length > 0 || state === "ready",
    error,
    reload: () => client.load({ subjectType: formType, subjectId: formId }),
    client
  }
}

export type LinksClient = ReturnType<typeof useFormLinks>["client"]
