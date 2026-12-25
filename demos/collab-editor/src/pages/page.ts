/** A page as lists show it. */
export interface PageSummary {
  id: string
  /** Empty until someone names it. */
  title: string
  /** The words under the title, one block on each line. */
  words: string
  changedAt: Date
  /** The user id of whoever changed it last, or `null` once they're gone. */
  changedBy: string | null
}

export const titleOf = ({ title }: Pick<PageSummary, "title">) => title || "Untitled page"
