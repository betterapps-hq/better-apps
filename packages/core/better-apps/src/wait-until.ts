/** Keeps a promise's work running after an answer is sent, as a Cloudflare Worker's execution context does. */
export type WaitUntil = (promise: Promise<unknown>) => void

/**
 * The `waitUntil` a handler gets, which hands failures of its work to `report`, since nobody else would hear of them.
 * It's `undefined` without one to pass on, so the handler knows that it has to wait for the work itself.
 */
export function reportingWaitUntil(
  waitUntil: WaitUntil | undefined,
  report: (error: unknown) => void
): WaitUntil | undefined {
  if (!waitUntil) {
    return undefined
  }
  return (work) => {
    const settled = work.then(() => undefined, report)
    try {
      waitUntil(settled)
    } catch {
      // The runtime refused it, such as after its context ended, so the work runs on without it.
    }
  }
}
