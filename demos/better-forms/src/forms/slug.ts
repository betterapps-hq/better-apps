import { deburr, kebabCase } from "@buildkitgg/typescript-utils"

/** What an address on the app's own domains can't be, since they're taken by the app itself. */
const taken = new Set(["api", "s", "f", "assets", "favicon"])

/** Turns words into the end of an address, such as "What's broken?" into `whats-broken`. */
export const toSlug = (words: string): string =>
  kebabCase(deburr(words).replace(/['’‘]/g, "")).slice(0, 60).replace(/-+$/, "")

/** Why it can't be the end of a short link, or nothing. */
export function whyNotEnding(ending: string): string | undefined {
  if (!ending) {
    return "Type what comes after the slash."
  }
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ending) ? undefined : "Use letters, numbers and single dashes."
}

/** Why it can't be the end of a form's address, or nothing. */
export const whyNotSlug = (slug: string): string | undefined =>
  whyNotEnding(slug) ?? (taken.has(slug) ? "We use that one ourselves. Try another." : undefined)
