import { now, type Clock } from "../test/clock"

const BrowserDate = globalThis.Date
let ahead = 0

/** The browser's `Date`, moved to when stories start. */
class StoryDate extends BrowserDate {
  constructor(...args: [] | ConstructorParameters<DateConstructor>) {
    super(...((args.length > 0 ? args : [StoryDate.now()]) as ConstructorParameters<DateConstructor>))
  }

  static override now() {
    return BrowserDate.now() + ahead
  }

  /** Dates that the browser makes are dates too. */
  static [Symbol.hasInstance](value: unknown) {
    return Object.prototype.toString.call(value) === "[object Date]"
  }
}

const set = (time: Date | number) => void (ahead = Number(time) - BrowserDate.now())

/** Stories start at the same moment, and run at the usual speed from there. */
export const storyClock: Clock = {
  start() {
    globalThis.Date = StoryDate as DateConstructor
    set(now)
  },
  set,
  pass: async (ms) => void (ahead += ms)
}
