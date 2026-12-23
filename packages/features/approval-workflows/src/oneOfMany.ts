import { BetterAppsError } from "better-apps"

/** One call of many: what it did, or why it couldn't. */
export type OneOfMany<Result> = ({ ok: true } & Result) | { ok: false; error: { code: string; message: string } }

/** Makes one call of many, keeping a refusal as its result. Anything else that fails stops the rest. */
export async function oneOfMany<Result>(call: () => Promise<Result>): Promise<OneOfMany<Result>> {
  try {
    return { ok: true, ...(await call()) }
  } catch (error) {
    if (error instanceof BetterAppsError) {
      return { ok: false, error: { code: error.code, message: error.message } }
    }
    throw error
  }
}
