// A clock that only moves when it's told to, in a test and in a story's browser alike.
const RealDate = globalThis.Date
let now = 0

class StoppedDate extends RealDate {
  constructor(...args: [] | ConstructorParameters<DateConstructor>) {
    super(...((args.length ? args : [now]) as ConstructorParameters<DateConstructor>))
  }

  static override now() {
    return now
  }

  /** Dates from before the clock stopped are dates too. */
  static [Symbol.hasInstance](value: unknown) {
    return Object.prototype.toString.call(value) === "[object Date]"
  }
}

/** Stops the clock at a moment, or moves it there. */
export function setClock(moment: Date | number): void {
  now = Number(moment)
  globalThis.Date = StoppedDate as DateConstructor
}

export function startClock(): void {
  globalThis.Date = RealDate
}
