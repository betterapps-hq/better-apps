import type { Outcome } from "./outcome"

/** A feature's own call as an `Outcome`: what it gives back, or why the server refused it, in its words. */
export async function attempt<Value>(call: Promise<Value>): Promise<Outcome<Value>> {
  try {
    return { ok: true, value: await call }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, message: error.message }
    }
    throw error
  }
}
