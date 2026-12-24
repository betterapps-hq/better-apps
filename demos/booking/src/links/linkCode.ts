/** What a short link's ending can be: letters, digits, `-` and `_`. */
export const linkCodePattern = "[A-Za-z0-9_\\-]{1,64}"

/** A link's own data, as this app writes it. */
export function sharedOnOf(metadata: Record<string, unknown> | null): string {
  return typeof metadata?.sharedOn === "string" ? metadata.sharedOn : ""
}
