import type { FormContent } from "../forms/formContent"
import type { LinkNotes } from "../links/linkNotes"

export type PosterWords = NonNullable<LinkNotes["poster"]>

/** What a poster says: its own words, or the form's. */
export const posterWords = (notes: LinkNotes | undefined, { name, description }: FormContent): PosterWords =>
  notes?.poster ?? { title: name, under: description, beside: "Answer on your phone" }

/** How large a poster's title is, in hundredths of its width. A long one gets smaller, so it keeps to a few lines. */
export const titleSize = (title: string): number => Math.min(10.4, 10.4 * Math.sqrt(30 / Math.max(title.length, 1)))
