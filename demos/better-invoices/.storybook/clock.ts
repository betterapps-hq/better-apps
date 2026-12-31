import { now } from "../test/now"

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
  static override [Symbol.hasInstance](value: unknown) {
    return Object.prototype.toString.call(value) === "[object Date]"
  }
}

/** Sets the time, which passes at its usual speed from there. */
export function setClock(time: Date): void {
  globalThis.Date = StoryDate as DateConstructor
  ahead = Number(time) - BrowserDate.now()
}

/** Every story starts at the same moment, which is also when the app dates its sample data. */
export const startClock = () => setClock(now)

startClock()
