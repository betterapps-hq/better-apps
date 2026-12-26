import { BetterAppsError, type ActionContext, type InputIssue } from "better-apps"

/** One call of many: what it did, or why it couldn't. */
export type OneOfMany<Result> = ({ ok: true } & Result) | { ok: false; error: RefusedCall }

/** Why one call of many couldn't be made, as the error of a call on its own says it. */
export type RefusedCall = {
  /** What to do about it, such as `CONFLICT`. */
  code: string
  /** The reason, in words. */
  message: string
  /** What's wrong with the input, for some `INVALID_INPUT`. */
  issues?: InputIssue[] | undefined
}

/**
 * Makes one call of many, keeping a failure as its result, so the calls before it aren't lost and the rest still go
 * ahead. An error that isn't a refusal, such as one from the app's own code, is reported to the app and says nothing here.
 */
export async function oneOfMany<Result>(
  { reportError }: Pick<ActionContext<unknown>, "reportError">,
  call: () => Promise<Result>
): Promise<OneOfMany<Result>> {
  try {
    return { ok: true, ...(await call()) }
  } catch (error) {
    if (error instanceof BetterAppsError) {
      const { code, message, issues } = error
      return { ok: false, error: { code, message, ...(issues && { issues }) } }
    }
    reportError(error)
    return { ok: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong." } }
  }
}
