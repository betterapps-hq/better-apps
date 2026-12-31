import { chunk, uniqBy } from "@buildkitgg/typescript-utils"

/** The most classes that one call can ask about. */
const classesPerCall = 100

/**
 * The next date of each class that has one. A page of dates can be full of one class that meets every day, so whoever
 * isn't on it is asked about again without the ones that are.
 */
export async function nextDates<Date extends { seriesId: string | null }>(
  classIds: readonly string[],
  /** Reads the first page of these classes' dates that are left, the soonest first. */
  read: (classIds: string[]) => Promise<{ events: Date[]; cursor: string | null }>
): Promise<Date[]> {
  const readNext = async (missing: string[]): Promise<Date[]> => {
    const { events, cursor } = await read(missing)
    const next = uniqBy(events, ({ seriesId }) => seriesId)
    const left = missing.filter((id) => !next.some(({ seriesId }) => seriesId === id))
    // Without another page, the others have no dates left.
    return cursor && next.length && left.length ? [...next, ...(await readNext(left))] : next
  }
  return (await Promise.all(chunk(classIds, classesPerCall).map(readNext))).flat()
}
