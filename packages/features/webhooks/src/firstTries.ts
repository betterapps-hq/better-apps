/** Which first tries start right away in this process. */
export type FirstTries<Item extends { id: string }> = {
  /** Takes places for the ones that fit, and returns those. The others are for the scheduled job. */
  take(items: readonly Item[]): Item[]
  leave(id: string): void
}

/**
 * Counts the first tries that are open in this process, up to `size`, and up to `mostOfOne` with the same owner, so one
 * that's slow doesn't hold up the others. Those without an owner only count towards `size`.
 *
 * A place is free again after `holdMs`, also when nobody left it. Workers can stop a call halfway, without a word to
 * its code.
 */
export function createFirstTries<Item extends { id: string }>({
  size,
  mostOfOne,
  holdMs,
  ownerOf
}: {
  size: number
  mostOfOne: number
  holdMs: number
  ownerOf: (item: Item) => string | null
}): FirstTries<Item> {
  const open = new Map<string, { owner: string | null; until: number }>()

  return {
    take(items) {
      const now = Date.now()
      const ofEach = new Map<string | null, number>()
      for (const [id, { owner, until }] of open) {
        if (until <= now) {
          open.delete(id)
        } else {
          ofEach.set(owner, (ofEach.get(owner) ?? 0) + 1)
        }
      }
      return items.filter((item) => {
        const owner = ownerOf(item)
        const count = ofEach.get(owner) ?? 0
        if (open.size >= size || (owner !== null && count >= mostOfOne)) {
          return false
        }
        ofEach.set(owner, count + 1)
        open.set(item.id, { owner, until: now + holdMs })
        return true
      })
    },
    leave: (id) => void open.delete(id)
  }
}
