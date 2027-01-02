export function isHosted(mode: string | undefined) {
  return mode === "azure" || mode === "aws"
}
