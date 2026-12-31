import type { FormLink } from "./useFormLinks"

/** The id of a link's row in the page. */
export const linkRowId = (linkId: string) => `link-${linkId}`

/** What can be done with a short link, from its row, its menu or its sheet. */
export interface LinkActions {
  onRename: (link: FormLink) => void
  onShowPoster: (link: FormLink) => void
  onTurnOff: (link: FormLink) => void
  onTurnOn: (link: FormLink) => void
}
