/** Somewhere the viewer was mentioned. */
export interface MentionSummary {
  id: string
  pageId: string
  threadId: string
  /** Who mentioned them, or `null` once they're gone. */
  authorId: string | null
  /** What they wrote, with names in place of mentions. */
  text: string
  createdAt: Date
  /** Whether it came after the viewer last looked at their mentions. */
  isNew: boolean
}
