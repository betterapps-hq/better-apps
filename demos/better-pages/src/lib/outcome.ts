/** What a change came to: done, or why it wasn't, in words for the person who asked. */
export type Outcome<Value = null> = { ok: true; value: Value } | { ok: false; message: string }

/** A reason to refuse a change that the person who asked can read. */
export class RefusedError extends Error {}

/** Runs a change and turns a refusal into an answer. Anything else that goes wrong stays an error. */
export async function outcomeOf<Value>(work: () => Promise<Value>): Promise<Outcome<Value>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    if (error instanceof RefusedError) {
      return { ok: false, message: error.message }
    }
    throw error
  }
}
