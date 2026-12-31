/** A link's own data, as this app writes it. */
export function sharedOnOf(metadata: Record<string, unknown> | null): string {
  return typeof metadata?.sharedOn === "string" ? metadata.sharedOn : ""
}
