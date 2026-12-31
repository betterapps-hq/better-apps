/**
 * Lets work go on by itself, such as a webhook to a slow server, so nobody waits for it. Node keeps running after it has
 * answered. A Worker would need its own `waitUntil` for this.
 */
export const keepWorking = (work: Promise<unknown>): void => void work

const timer = Symbol.for("better-apps-example.deliver-events")
const scope = globalThis as { [timer]?: ReturnType<typeof setInterval> }

/**
 * Delivers events left for later, such as domains' scheduled checks, every minute, since Node has no cron trigger. One
 * timer per process, even when the dev server reloads the app.
 */
export function deliverEveryMinute(deliver: () => Promise<unknown>): void {
  clearInterval(scope[timer])
  scope[timer] = setInterval(() => {
    deliver().catch((error: unknown) => console.error("Delivering events failed", error))
  }, 60_000)
  scope[timer].unref()
}
