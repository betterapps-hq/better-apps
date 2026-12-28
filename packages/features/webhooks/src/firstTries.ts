/** Which deliveries get their first try right away. */
export type FirstTries = {
  /** Takes places for the deliveries that fit, and returns those. The others are for the scheduled job. */
  take<Delivery extends { id: string; destinationId: string }>(deliveries: readonly Delivery[]): Delivery[]
  leave(deliveryId: string): void
}

/**
 * Counts the first tries that are open in this process, up to `size`. One destination gets at most half of them, so a
 * slow receiver doesn't hold up the others.
 *
 * A place is free again after `holdMs`, also when nobody left it. Workers can stop a call halfway, without a word to
 * its code.
 */
export function createFirstTries({ size, holdMs }: { size: number; holdMs: number }): FirstTries {
  const open = new Map<string, { destinationId: string; until: number }>()
  const mostOfOne = Math.max(1, Math.ceil(size / 2))

  return {
    take(deliveries) {
      const now = Date.now()
      const ofEach = new Map<string, number>()
      for (const [id, { destinationId, until }] of open) {
        if (until <= now) {
          open.delete(id)
        } else {
          ofEach.set(destinationId, (ofEach.get(destinationId) ?? 0) + 1)
        }
      }
      return deliveries.filter(({ id, destinationId }) => {
        const count = ofEach.get(destinationId) ?? 0
        if (open.size >= size || count >= mostOfOne) {
          return false
        }
        ofEach.set(destinationId, count + 1)
        open.set(id, { destinationId, until: now + holdMs })
        return true
      })
    },
    leave: (deliveryId) => void open.delete(deliveryId)
  }
}
