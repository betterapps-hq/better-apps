// Who's next, when many people change things at the same moment. The database lets one of those who want the same thing
// through at a time and refuses the rest. So the others wait here for their turn instead of trying in vain, which would
// slow down the one who gets through. Only so many read at once too, or a crowd would keep everyone waiting until it's
// too late for all of them. It goes for one server, and nothing relies on it: another server can still be first. Each
// waits on a timer of its own, since one request on Cloudflare Workers can't wait for something that another one does.
import type { Draft } from "./change.js"

/** Someone who's changing something now. Those who came first go first. */
type Place = {
  number: number
  /** What they want to change, once they know. */
  wants: ReadonlySet<string>
  /** Whether they're working it out, and not only waiting for their turn. */
  isWorking: boolean
  /** Until when others wait for them. A request that was cut off never says that it's done. */
  countsUntil: number
  /** Whether they should look again before their turn, since there may be nothing left to wait for. */
  isCalled: boolean
}

/** Everyone who's changing something now. Whoever's time is up is taken out by the next one who looks. */
const places = new Set<Place>()

/** How many changes are worked out at once. */
const mostAtOnce = 20
/** How long others wait for someone whose turn it is, in milliseconds. */
const longestTurn = 2000
/** How long someone waits before looking again, for each one before them and at most. */
const [waitForEach, longestWait] = [4, 100]

let lastNumber = 0

/** What a change claims, without the number that it has to be the first to take. */
export const whatIsClaimed = ({ claims }: Pick<Draft, "claims">): string[] =>
  claims.flatMap(({ model, where: [first] }) =>
    first && "value" in first ? [`${model}:${String(first.value).replace(/:\d+$/, "")}`] : []
  )

/** A place in line for one change. */
export function newTurn() {
  lastNumber += 1
  const place: Place = { number: lastNumber, wants: new Set(), isWorking: false, countsUntil: 0, isCalled: false }

  const sharesWith = ({ wants }: Place): boolean => Array.from(place.wants).some((what) => wants.has(what))
  /** How many of some of them came first. */
  const countBefore = (isOne: (other: Place) => boolean): number => {
    const now = performance.now()
    let count = 0
    for (const other of places) {
      if (other.countsUntil <= now) {
        places.delete(other)
      } else if (other.number < place.number && isOne(other)) {
        count += 1
      }
    }
    return count
  }

  /** Waits while others are before it, or until a time. Returns whether it had to. */
  const waitWhile = async (countOthers: () => number, until: number): Promise<boolean> => {
    place.isCalled = false
    for (let hasWaited = false; ; hasWaited = true) {
      const now = performance.now()
      place.countsUntil = now + longestTurn
      places.add(place)
      const others = countOthers()
      if (others <= 0 || place.isCalled || now > until) {
        return hasWaited
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(others * waitForEach, longestWait)))
    }
  }

  return {
    /** Waits until there's room to work a change out, or until a time. */
    start: async (until: number): Promise<void> => {
      place.isWorking = true
      await waitWhile(() => countBefore(({ isWorking }) => isWorking) - mostAtOnce + 1, until)
    },
    /**
     * Waits until nobody who wants any of the same is before it, or until a time. Returns whether it had to, since what
     * it goes by has changed then.
     */
    wait: async (what: readonly string[], until: number): Promise<boolean> => {
      place.wants = new Set(what)
      // While it waits, someone else can work something out.
      place.isWorking = countBefore(sharesWith) === 0
      return waitWhile(() => countBefore(sharesWith), until)
    },
    /**
     * Leaves for good. Someone who's turned down at their turn, such as when an event is full, calls everyone behind
     * them.
     */
    leave: ({ isTurnedDown }: { isTurnedDown: boolean }): void => {
      places.delete(place)
      if (isTurnedDown && countBefore(sharesWith) === 0) {
        for (const other of places) {
          other.isCalled ||= sharesWith(other)
        }
      }
    }
  }
}

/** How many are changing something, for a test. */
export const countPlaces = (): number => places.size
