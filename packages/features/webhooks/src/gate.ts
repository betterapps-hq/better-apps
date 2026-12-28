/** Lets some requests be open at the same time. The others wait until there's room. */
export type Gate = {
  /** Waits for room, and takes up to `most` places of it. Returns how many. */
  enter(most: number): Promise<number>
  leave(places: number): void
}

export function createGate(size: number): Gate {
  let free = size
  const waiting: (() => void)[] = []
  return {
    async enter(most) {
      while (free === 0) {
        await new Promise<void>((resolve) => waiting.push(resolve))
      }
      const places = Math.min(most, free)
      free -= places
      return places
    },
    leave(places) {
      free += places
      waiting.splice(0, places).forEach((resolve) => resolve())
    }
  }
}

/** A gate for some of the places of another one, so whoever goes through it never takes more than that. */
export function createGateWithin(outer: Gate, size: number): Gate {
  const own = createGate(size)
  return {
    async enter(most) {
      const wanted = await own.enter(most)
      const places = await outer.enter(wanted)
      own.leave(wanted - places)
      return places
    },
    leave(places) {
      own.leave(places)
      outer.leave(places)
    }
  }
}
