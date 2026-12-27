/**
 * Node's `AsyncLocalStorage`, which a browser doesn't have. Whatever runs inside `run` finds its store until that's done.
 * It can't tell two things apart that run at the same time, so the site takes one request at a time in Storybook.
 */
export class AsyncLocalStorage<Store> {
  readonly #open: { store: Store }[] = []

  run<Result, Args extends unknown[]>(store: Store, work: (...args: Args) => Result, ...args: Args): Result {
    const entry = { store }
    this.#open.push(entry)
    const leave = () => void this.#open.splice(this.#open.indexOf(entry), 1)
    let isWaiting = false
    try {
      const result = work(...args)
      if (result instanceof Promise) {
        isWaiting = true
        return result.finally(leave) as Result
      }
      return result
    } finally {
      if (!isWaiting) {
        leave()
      }
    }
  }

  getStore(): Store | undefined {
    return this.#open.at(-1)?.store
  }
}
