/** How many answers a page starts with, and how many more a press adds. */
export const step = 50

/** The most answers a page lists. Anyone after an older one searches for it, or downloads them all. */
export const mostShown = 5000

/** How many answers to read for the next press of "Show more", or nothing when there's no more to show. */
export const moreThan = (show: number, { shown, found }: { shown: number; found: number }): number | undefined =>
  shown < found && show < mostShown ? Math.min(show + step, mostShown) : undefined
