// What the app takes from Void itself.
const work = new Set<Promise<unknown>>()

/** Lets something go on after the answer to a request, as a Worker does. */
export const waitUntil = (promise: Promise<unknown>): void => {
  work.add(promise)
  void promise.finally(() => work.delete(promise)).catch(() => undefined)
}

/** Waits for whatever goes on after an answer. */
export async function workDone(): Promise<void> {
  while (work.size > 0) {
    await Promise.allSettled(work)
  }
}

export const defineScheduled = <Job>(job: Job): Job => job
